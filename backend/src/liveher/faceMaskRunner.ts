import { mkdir, readdir, readFile, rm, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import { extname, join } from 'path'
import { spawn } from 'node:child_process'

/**
 * `facemask/face_mask.py` 실행 래퍼.
 *
 *  - auto-comfy `face-mask.routes.ts` 와 동일한 방식: `facemask/input/` 비우고 입력
 *    파일을 복사 → `python face_mask.py [--soft]` 1회 spawn → `facemask/output/` 의
 *    결과 PNG 들을 메모리로 회수.
 *  - `face_mask.py` 의 `__main__` 이 SAM ViT-B 를 1회만 로드한 뒤 모든 이미지를
 *    순회하므로 **chunk 단위 호출 = 한 번 로드 후 N장 처리** 가 됩니다.
 *  - 동시에 두 잡이 같은 폴더를 만지지 못하도록 `processingLock` 으로 직렬화.
 *
 * 입력은 RGB 이미지(PNG/JPG/WEBP/BMP), 출력은 **RGBA PNG (얼굴 영역 alpha=0)** 로
 * Moody V2 워크플로우의 `LoadImage` 가 그대로 받을 수 있는 형식입니다.
 */

export interface FaceMaskInput {
  /** 입력에서 출력으로 매칭하기 위한 안정 키 (보통 원본 파일 이름). */
  key: string
  /** 원본 파일 이름 (확장자 포함). */
  filename: string
  /** 원본 파일 바이트. */
  buffer: Buffer
}

export interface FaceMaskOutput {
  key: string
  /** RGBA PNG 바이트 (얼굴 영역 alpha=0). */
  buffer: Buffer
  /** face-mask 단계에서 얼굴이 검출되지 않은 경우 true. */
  faceMissed: boolean
}

export interface RunFaceMaskOptions {
  soft?: boolean
  /** 최대 동시 처리 chunk 크기 — 기본 8. (face_mask.py 자체는 input/ 의 모두 처리.) */
  chunkSize?: number
  pythonBin?: string
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
}

const FACEMASK_DIR = join(process.cwd(), '..', 'facemask')
const INPUT_DIR = join(FACEMASK_DIR, 'input')
const OUTPUT_DIR = join(FACEMASK_DIR, 'output')

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp'])

let processingLock = false

function safeBaseStem(name: string): string {
  return name
    .replace(/^.*[\\/]/g, '')
    .replace(/\.[^.]+$/i, '')
    .replace(/[^\w.\-]/g, '_')
    .slice(0, 200) || 'image'
}

function pythonBinFromEnv(override?: string): string {
  if (override?.trim()) return override.trim()
  const env = process.env.FACEMASK_PYTHON_BIN?.trim()
  if (env) return env
  return process.platform === 'win32' ? 'python' : 'python3'
}

/** facemask 디렉터리가 실제로 존재하고 face_mask.py 가 있는지 확인. */
export function isFaceMaskAvailable(): { ok: boolean; reason?: string } {
  if (!existsSync(FACEMASK_DIR))
    return { ok: false, reason: `facemask folder missing at ${FACEMASK_DIR}` }
  if (!existsSync(join(FACEMASK_DIR, 'face_mask.py')))
    return { ok: false, reason: 'facemask/face_mask.py not found' }
  return { ok: true }
}

/** facemask 단일 이미지 미리보기. 한 장만 처리하고 결과 RGBA PNG 를 반환. */
export async function runFaceMaskPreview(
  filename: string,
  buffer: Buffer,
  opts: { soft?: boolean; pythonBin?: string } = {},
): Promise<FaceMaskOutput> {
  const out = await runFaceMaskBatch(
    [{ key: filename, filename, buffer }],
    {
      soft: opts.soft,
      pythonBin: opts.pythonBin,
      chunkSize: 1,
    },
  )
  if (out.length === 0)
    throw new Error('face_mask.py 가 출력 파일을 생성하지 못했습니다.')
  return out[0]
}

/**
 * 배치 face-mask. 입력 N장 → 출력 N장 매핑(미감지 포함). chunkSize 만큼 묶어서
 * `python face_mask.py` 를 호출하므로 한 chunk 안에서는 SAM 이 1회만 로드됨.
 */
export async function runFaceMaskBatch(
  inputs: FaceMaskInput[],
  opts: RunFaceMaskOptions = {},
): Promise<FaceMaskOutput[]> {
  const avail = isFaceMaskAvailable()
  if (!avail.ok) throw new Error(avail.reason ?? 'facemask not available')
  if (inputs.length === 0) return []

  while (processingLock) {
    if (opts.signal?.aborted) throw new Error('aborted')
    await new Promise((r) => setTimeout(r, 250))
  }
  processingLock = true

  try {
    const chunkSize = Math.max(1, Math.floor(opts.chunkSize ?? 8))
    const pythonBin = pythonBinFromEnv(opts.pythonBin)
    const soft = Boolean(opts.soft)
    const total = inputs.length
    let done = 0
    const results: FaceMaskOutput[] = []

    for (let i = 0; i < inputs.length; i += chunkSize) {
      if (opts.signal?.aborted) throw new Error('aborted')
      const chunk = inputs.slice(i, i + chunkSize)

      // (1) clear input/ + output/, write chunk into input/ with index-prefixed names
      //     so we can deterministically map output → input key.
      await mkdir(INPUT_DIR, { recursive: true })
      await mkdir(OUTPUT_DIR, { recursive: true })
      const inExisting = await readdir(INPUT_DIR).catch(() => [] as string[])
      for (const f of inExisting) await rm(join(INPUT_DIR, f), { force: true })
      const outExisting = await readdir(OUTPUT_DIR).catch(() => [] as string[])
      for (const f of outExisting) await rm(join(OUTPUT_DIR, f), { force: true })

      const indexToKey = new Map<string, string>()
      for (let idx = 0; idx < chunk.length; idx++) {
        const item = chunk[idx]
        const ext = (() => {
          const e = extname(item.filename).toLowerCase()
          return IMAGE_EXTS.has(e) ? e : '.png'
        })()
        const stem = `${String(idx).padStart(4, '0')}_${safeBaseStem(item.filename)}`
        const inputName = `${stem}${ext}`
        await writeFile(join(INPUT_DIR, inputName), item.buffer)
        indexToKey.set(stem, item.key)
      }

      // (2) run python face_mask.py [--soft]
      await new Promise<void>((resolve, reject) => {
        const args = ['face_mask.py']
        if (soft) args.push('--soft')
        const child = spawn(pythonBin, args, {
          cwd: FACEMASK_DIR,
          stdio: ['ignore', 'pipe', 'pipe'],
        })

        let stderrBuf = ''
        child.stdout?.on('data', () => {})
        child.stderr?.on('data', (d) => {
          stderrBuf += d.toString()
        })
        child.on('error', reject)
        child.on('close', (code) => {
          if (code === 0) resolve()
          else
            reject(
              new Error(
                `face_mask.py exited ${code}: ${stderrBuf.slice(-500) || '(no stderr)'}`,
              ),
            )
        })

        if (opts.signal) {
          const onAbort = () => {
            try {
              child.kill('SIGTERM')
            } catch {
              /* ignore */
            }
          }
          opts.signal.addEventListener('abort', onAbort, { once: true })
        }
      })

      // (3) collect output/ → results. face_mask.py writes "<stem>.png" or
      //     "<stem>_fail.png" if no face detected.
      const outFiles = await readdir(OUTPUT_DIR).catch(() => [] as string[])
      for (const fname of outFiles) {
        const fail = fname.endsWith('_fail.png')
        const stem = fname.replace(/\.png$/i, '').replace(/_fail$/, '')
        const key = indexToKey.get(stem)
        if (!key) continue
        const buf = await readFile(join(OUTPUT_DIR, fname))
        results.push({ key, buffer: buf, faceMissed: fail })
      }

      done += chunk.length
      opts.onProgress?.(done, total)
    }

    return results
  } finally {
    processingLock = false
  }
}
