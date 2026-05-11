import { mkdir, readdir, readFile, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import { extname, join } from 'path'
import { randomUUID } from 'node:crypto'
import { comfyService } from '../comfy/comfyService.js'
import { comfyManager } from '../comfy/comfyManager.js'
import { instanceQueueManager } from '../comfy/instanceQueueManager.js'
import { podUsageTracker } from '../comfy/podUsageTracker.js'
import { runPodService } from '../comfy/runpodService.js'
import { getComfyUiApiUrl, getMoodyWorkflowApiPath } from '../config.js'
import { DEFAULT_FACE_SWAP_PREFIX, MOODY_NODE_IDS } from './constants.js'
import {
  ensureDirectory,
  ensureFilenameWithExt,
  sanitizeSegment,
} from './saveMedia.js'
import {
  isFaceMaskAvailable,
  runFaceMaskBatch,
  type FaceMaskInput,
  type FaceMaskOutput,
} from './faceMaskRunner.js'
import {
  applyFaceSwapLorasToPrompt,
  type FaceSwapLoraEntry,
} from './faceSwapLora.js'

/**
 * 폴더 자동 Face-Swap.
 *
 *  - 입력 폴더 자동 감지:
 *      • 하위에 디렉터리가 있으면 **pose tree** — 각 하위 폴더 = 포즈 그룹.
 *      • 디렉터리가 없으면 **flat** — 한 그룹 (`_flat`).
 *  - 각 그룹마다 chunk 단위로 `face_mask.py` 호출 → RGBA PNG → ComfyUI 업로드 →
 *    Moody V2 워크플로우 실행 → 결과 저장 (`<outputDir>/<group>/<base>_swap.png`).
 *  - face 검출 실패 PNG 는 V2 단계 건너뛰고 로그에만 남김.
 *  - Pause/Resume/Stop 은 chunk 경계 + V2 호출 사이에서 평가.
 *  - Comfy 인스턴스 multi-route + RunPod 사용량 추적은 `/faceswap/run` 과 동일 규약.
 */

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp'])

export interface FaceSwapBatchParams {
  inputDir: string
  outputDir: string
  /**
   * 캐릭터 정체성 PREFIX — `presetFields.characterPrefix` 와 동일 의미로
   * V2 워크플로우 prompt 노드의 가장 앞에 prepend (다른 LiveHer 패널과 일관).
   */
  characterPrefix: string
  extraPrefix: string
  /** base seed; null = 매 V2 호출에 새 랜덤 시드 주입. */
  seed: number | null
  soft: boolean
  instanceId: string | null
  autoStopPod: boolean
  chunkSize?: number
  /** 입력당 V2 호출 횟수 (1–6). face-mask 자체는 1회만 실행 후 재사용. */
  seedsPerImage?: number
  /** Power Lora Loader 노드(446)로 주입할 LoRA 목록. undefined 면 워크플로우 기본값 유지. */
  loras?: FaceSwapLoraEntry[]
  /**
   * face-mask 가 만든 RGBA PNG 를 `<outputDir>/_mask/<group>/` 에도 따로
   * 보관할지 여부. 기본 true (디버그/검수용).
   */
  saveMaskedImages?: boolean
}

export interface FaceSwapBatchJob {
  id: string
  inputDir: string
  outputDir: string
  characterPrefix: string
  extraPrefix: string
  seed: number | null
  soft: boolean
  instanceId: string | null
  autoStopPod: boolean
  chunkSize: number
  seedsPerImage: number
  loras: FaceSwapLoraEntry[] | null
  saveMaskedImages: boolean
  /** 저장된 mask PNG 수 (saveMaskedImages=true 일 때만). */
  savedMaskedImages: number
  status: 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'stopped'
  /** 입력 이미지 수 (스캔 결과). */
  totalImages: number
  /** 입력 이미지 진행 — V2 시도가 끝난 입력 수. */
  doneImages: number
  /** face-mask 단계에서 처리된 입력 수. */
  maskedImages: number
  /** face 검출 실패 → V2 전체 스킵된 입력 수. */
  faceMissedImages: number
  /** 저장 성공한 V2 출력 수 (입력당 최대 seedsPerImage). */
  savedImages: number
  /** V2 실패 호출 수 (입력 단위 아님, 호출 단위). */
  failedImages: number
  /** 총 V2 호출 예정 수 (= totalImages × seedsPerImage). */
  totalOutputs: number
  /** 현재 처리 중인 입력 안에서 몇 번째 시드인지 (0..seedsPerImage). */
  currentImageSeedIndex: number
  /** 검출된 그룹(포즈 폴더 또는 _flat). */
  groups: string[]
  createdAt: string
  completedAt?: string
  error?: string
  logs: string[]
}

/** Z-Image / KSampler 가 받을 수 있는 32-bit 안의 안전한 랜덤 시드. */
function randomSeed32(): number {
  return Math.floor(Math.random() * 2_147_483_647) + 1
}

interface ImageTask {
  group: string
  filename: string
  fullPath: string
  buffer: Buffer
}

class FaceSwapBatchService {
  private jobs = new Map<string, FaceSwapBatchJob>()
  private paused = new Map<string, boolean>()
  private stopped = new Map<string, boolean>()

  private addLog(jobId: string, message: string): void {
    const job = this.jobs.get(jobId)
    if (!job) return
    const line = `[${new Date().toISOString()}] ${message}`
    job.logs.push(line)
    console.log(`[face-swap-batch ${jobId.slice(0, 8)}] ${message}`)
  }

  /** 입력 폴더 → 그룹별 이미지 task 목록. */
  private async scanInput(inputDir: string): Promise<{
    groups: Map<string, ImageTask[]>
  }> {
    if (!existsSync(inputDir))
      throw new Error(`inputDir does not exist: ${inputDir}`)

    const entries = await readdir(inputDir, { withFileTypes: true })
    const directories = entries.filter((e) => e.isDirectory())
    const groups = new Map<string, ImageTask[]>()

    if (directories.length > 0) {
      // pose tree
      for (const dirent of directories) {
        const groupName = dirent.name
        const dirPath = join(inputDir, groupName)
        const files = await readdir(dirPath).catch(() => [] as string[])
        const tasks: ImageTask[] = []
        for (const fname of files) {
          if (!IMAGE_EXTS.has(extname(fname).toLowerCase())) continue
          const fullPath = join(dirPath, fname)
          tasks.push({
            group: groupName,
            filename: fname,
            fullPath,
            buffer: Buffer.alloc(0), // lazy-loaded later
          })
        }
        if (tasks.length > 0) groups.set(groupName, tasks)
      }
    } else {
      // flat
      const tasks: ImageTask[] = []
      for (const dirent of entries) {
        if (!dirent.isFile()) continue
        if (!IMAGE_EXTS.has(extname(dirent.name).toLowerCase())) continue
        tasks.push({
          group: '_flat',
          filename: dirent.name,
          fullPath: join(inputDir, dirent.name),
          buffer: Buffer.alloc(0),
        })
      }
      if (tasks.length > 0) groups.set('_flat', tasks)
    }

    return { groups }
  }

  async createJob(params: FaceSwapBatchParams): Promise<FaceSwapBatchJob> {
    const a = isFaceMaskAvailable()
    if (!a.ok) throw new Error(a.reason ?? 'facemask not available')

    const { groups } = await this.scanInput(params.inputDir)
    const totalImages = Array.from(groups.values()).reduce(
      (n, list) => n + list.length,
      0,
    )

    const seedsPerImage = Math.max(
      1,
      Math.min(6, Math.floor(params.seedsPerImage ?? 1)),
    )

    const loras = Array.isArray(params.loras)
      ? params.loras
          .filter(
            (l): l is FaceSwapLoraEntry =>
              !!l && typeof l.lora === 'string' && l.lora.trim() !== '',
          )
          .map((l) => ({
            on: l.on !== false,
            lora: l.lora.trim(),
            strength:
              typeof l.strength === 'number' && Number.isFinite(l.strength)
                ? l.strength
                : 1.0,
          }))
      : null

    const job: FaceSwapBatchJob = {
      id: randomUUID(),
      inputDir: params.inputDir,
      outputDir: params.outputDir,
      characterPrefix: params.characterPrefix ?? '',
      extraPrefix: params.extraPrefix,
      seed: params.seed,
      soft: params.soft,
      instanceId: params.instanceId,
      autoStopPod: params.autoStopPod,
      chunkSize: Math.max(1, Math.min(32, Math.floor(params.chunkSize ?? 8))),
      seedsPerImage,
      loras,
      saveMaskedImages: params.saveMaskedImages !== false,
      savedMaskedImages: 0,
      status: 'pending',
      totalImages,
      doneImages: 0,
      maskedImages: 0,
      faceMissedImages: 0,
      savedImages: 0,
      failedImages: 0,
      totalOutputs: totalImages * seedsPerImage,
      currentImageSeedIndex: 0,
      groups: Array.from(groups.keys()),
      createdAt: new Date().toISOString(),
      logs: [],
    }
    this.jobs.set(job.id, job)
    this.paused.set(job.id, false)
    this.stopped.set(job.id, false)
    const loraSummary =
      loras === null
        ? 'workflow default'
        : loras.length === 0
          ? 'NONE (LoRA bypass)'
          : `${loras.length} entry/entries (${loras.map((l) => `${l.lora}@${l.strength}`).join(', ')})`
    this.addLog(
      job.id,
      `Created: ${job.groups.length} group(s), ${totalImages} image(s) × ${seedsPerImage} seed(s) = ${job.totalOutputs} V2 call(s). inputDir=${params.inputDir} · LoRA=${loraSummary}${job.saveMaskedImages ? ' · mask save=on' : ''}`,
    )
    return job
  }

  startJob(jobId: string): void {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error(`Job ${jobId} not found`)
    if (job.status === 'running')
      throw new Error(`Job ${jobId} is already running`)
    void this.runJob(jobId)
  }

  pauseJob(jobId: string): void {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error(`Job ${jobId} not found`)
    if (job.status !== 'running')
      throw new Error(`Job ${jobId} is not running`)
    this.paused.set(jobId, true)
    job.status = 'paused'
    this.addLog(jobId, 'Paused')
  }

  resumeJob(jobId: string): void {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error(`Job ${jobId} not found`)
    if (job.status !== 'paused')
      throw new Error(`Job ${jobId} is not paused`)
    this.paused.set(jobId, false)
    job.status = 'running'
    this.addLog(jobId, 'Resumed')
  }

  stopJob(jobId: string): void {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error(`Job ${jobId} not found`)
    this.stopped.set(jobId, true)
    this.paused.set(jobId, false)
    if (job.status !== 'completed' && job.status !== 'failed')
      job.status = 'stopped'
    this.addLog(jobId, 'Stop requested')
  }

  getJob(jobId: string): FaceSwapBatchJob | undefined {
    return this.jobs.get(jobId)
  }

  getAllJobs(): FaceSwapBatchJob[] {
    return Array.from(this.jobs.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    )
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms))
  }

  /** 일시정지/중지 체크. true 면 호출자가 즉시 빠져나가야 한다. */
  private async waitWhilePaused(jobId: string): Promise<boolean> {
    while (this.paused.get(jobId)) await this.sleep(500)
    return Boolean(this.stopped.get(jobId))
  }

  private resolveComfy(job: FaceSwapBatchJob): {
    comfy: import('../comfy/comfyService.js').ComfyService
    instanceId: string | null
    url: string
  } {
    if (job.instanceId && comfyManager.hasInstance(job.instanceId)) {
      const c = comfyManager.getInstance(job.instanceId)
      return { comfy: c, instanceId: job.instanceId, url: c.getApiUrl() }
    }
    if (comfyManager.size() > 0) {
      const id = comfyManager.getDefaultInstanceId()
      const c = comfyManager.getInstance(id)
      return { comfy: c, instanceId: id, url: c.getApiUrl() }
    }
    const legacyUrl = getComfyUiApiUrl()
    if (!legacyUrl) throw new Error('COMFYUI_API_URL is not configured')
    comfyService.setApiUrl(legacyUrl)
    return { comfy: comfyService, instanceId: null, url: legacyUrl }
  }

  private async runOneSwap(
    job: FaceSwapBatchJob,
    uploadedName: string,
    sourceFilename: string,
    comfy: import('../comfy/comfyService.js').ComfyService,
    instanceId: string | null,
    promptTemplate: string,
    seed: number,
  ): Promise<{ filename: string; subfolder?: string; type?: string } | null> {
    const prompt = JSON.parse(promptTemplate) as Record<
      string,
      { class_type: string; inputs: Record<string, unknown> }
    >

    const loadId = MOODY_NODE_IDS.loadImage
    const prefixId = MOODY_NODE_IDS.additionalPromptPrefix

    const loadNode = prompt[loadId]
    if (!loadNode?.inputs)
      throw new Error(`Workflow missing LoadImage node ${loadId}`)
    loadNode.inputs.image = uploadedName

    const prefixNode = prompt[prefixId]
    if (prefixNode?.inputs) {
      const prev = String(
        prefixNode.inputs.value ?? prefixNode.inputs.text ?? '',
      )
      // 순서: DEFAULT_FACE_SWAP_PREFIX(워크플로우 룩) → characterPrefix(캐릭터
      //       정체성) → extraPrefix(이 작업의 특수 prefix) → prev(워크플로우 default).
      const parts = [
        DEFAULT_FACE_SWAP_PREFIX,
        job.characterPrefix.trim(),
        job.extraPrefix.trim(),
        prev,
      ].filter((s) => s !== '')
      const merged = parts.join('\n')
      prefixNode.inputs.value = merged
      if ('text' in prefixNode.inputs) prefixNode.inputs.text = merged
    }

    // 모든 seed/noise_seed 슬롯을 일괄 덮어써서 KSampler·UltimateSDUpscale·rgthree
    // 모두에 동일한 시드가 들어가도록 한다 (V2 의 일부 시드는 하드코딩되어 있어
    // 강제 주입이 필요).
    if (Number.isFinite(seed)) {
      for (const [, node] of Object.entries(prompt)) {
        if (!node?.inputs) continue
        if ('seed' in node.inputs) node.inputs.seed = seed
        if ('noise_seed' in node.inputs) node.inputs.noise_seed = seed
      }
    }

    // LoRA 슬롯 패치 (job.loras === null 이면 워크플로우 기본값 그대로).
    if (job.loras !== null) {
      applyFaceSwapLorasToPrompt(prompt, job.loras)
    }
    void sourceFilename

    // queue execution per Comfy instance.
    let exec: Awaited<ReturnType<typeof comfy.executeWorkflow>> | null = null
    let execErr: unknown = null
    if (instanceId) {
      await new Promise<void>((resolve) => {
        instanceQueueManager.enqueue({
          jobId: `face-swap-batch-${job.id}`,
          serviceType: 'face-swap',
          label: `FaceSwap batch ${sourceFilename}`,
          instanceId,
          onStart: async () => {
            try {
              exec = await comfy.executeWorkflow(prompt)
            } catch (e) {
              execErr = e
            } finally {
              resolve()
            }
          },
        })
      })
    } else {
      exec = await comfy.executeWorkflow(prompt)
    }
    if (execErr) throw execErr
    if (!exec) throw new Error('execution returned no result')

    const saveId = MOODY_NODE_IDS.saveImageMain
    const imgs = exec.outputs[saveId]?.images
    const first = imgs?.[0]
    return first?.filename ? first : null
  }

  private async runJob(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId)
    if (!job) return
    job.status = 'running'
    this.addLog(jobId, 'Run start')

    let podAcquired = false
    let resolvedUrl = ''
    let resolvedInstanceId: string | null = null
    let comfy: import('../comfy/comfyService.js').ComfyService | null = null

    try {
      const apiPath = getMoodyWorkflowApiPath()
      if (!existsSync(apiPath))
        throw new Error(`Moody workflow JSON not found at ${apiPath}`)
      const promptTemplate = await readFile(apiPath, 'utf-8')

      const resolved = this.resolveComfy(job)
      comfy = resolved.comfy
      resolvedInstanceId = resolved.instanceId
      resolvedUrl = resolved.url
      const podId = runPodService.extractPodIdFromUrl(resolvedUrl)
      if (job.autoStopPod && podId) {
        podUsageTracker.acquire(podId)
        podAcquired = true
      }

      const { groups } = await this.scanInput(job.inputDir)
      job.totalImages = Array.from(groups.values()).reduce(
        (n, list) => n + list.length,
        0,
      )
      job.totalOutputs = job.totalImages * job.seedsPerImage
      job.groups = Array.from(groups.keys())

      await ensureDirectory(job.outputDir)

      for (const [groupName, tasks] of groups) {
        if (await this.waitWhilePaused(jobId)) {
          job.status = 'stopped'
          this.addLog(jobId, 'Stopped by user')
          return
        }

        const isFlatSingle = job.groups.length === 1 && groupName === '_flat'
        const groupOut = isFlatSingle
          ? job.outputDir
          : join(job.outputDir, sanitizeSegment(groupName))
        await mkdir(groupOut, { recursive: true })
        // _mask 폴더는 항상 그룹 단위로 분리 (flat 케이스 포함) — 결과물과 섞이지
        // 않도록 출력 폴더 직속 `_mask/` 아래로 모은다.
        const maskGroupOut = isFlatSingle
          ? join(job.outputDir, '_mask')
          : join(job.outputDir, '_mask', sanitizeSegment(groupName))
        if (job.saveMaskedImages) {
          await mkdir(maskGroupOut, { recursive: true })
        }
        this.addLog(
          jobId,
          `Group "${groupName}": ${tasks.length} image(s) → ${groupOut}${job.saveMaskedImages ? ` (mask → ${maskGroupOut})` : ''}`,
        )

        // load buffers up-front (small cost vs. SAM, but avoid repeat IO).
        for (const t of tasks) {
          if (t.buffer.length === 0) {
            t.buffer = await readFile(t.fullPath)
          }
        }

        const chunkSize = job.chunkSize
        for (let i = 0; i < tasks.length; i += chunkSize) {
          if (await this.waitWhilePaused(jobId)) {
            job.status = 'stopped'
            this.addLog(jobId, 'Stopped by user')
            return
          }
          const chunk = tasks.slice(i, i + chunkSize)
          this.addLog(
            jobId,
            `  face-mask chunk ${Math.floor(i / chunkSize) + 1}: ${chunk.length} image(s)`,
          )

          const inputs: FaceMaskInput[] = chunk.map((t) => ({
            key: t.fullPath,
            filename: t.filename,
            buffer: t.buffer,
          }))
          let masked: FaceMaskOutput[] = []
          try {
            masked = await runFaceMaskBatch(inputs, {
              soft: job.soft,
              chunkSize: chunk.length,
            })
            job.maskedImages += masked.length
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e)
            this.addLog(jobId, `  ✗ face-mask chunk failed: ${msg}`)
            job.failedImages += chunk.length * job.seedsPerImage
            job.doneImages += chunk.length
            continue
          }

          const byKey = new Map<string, FaceMaskOutput>()
          for (const m of masked) byKey.set(m.key, m)

          // 마스킹된 RGBA PNG 도 따로 보관 (검수/디버깅용). 실패해도 V2 단계는
          // 계속 진행한다.
          if (job.saveMaskedImages) {
            for (const m of masked) {
              if (m.faceMissed) continue
              const baseT = chunk.find((t) => t.fullPath === m.key)
              if (!baseT) continue
              const stem = baseT.filename.replace(/\.[^.]+$/i, '')
              const maskPath = join(maskGroupOut, `${stem}__mask.png`)
              try {
                await writeFile(maskPath, m.buffer)
                job.savedMaskedImages += 1
              } catch (e) {
                const msg = e instanceof Error ? e.message : String(e)
                this.addLog(
                  jobId,
                  `  ! mask save failed for ${baseT.filename}: ${msg}`,
                )
              }
            }
          }

          for (const t of chunk) {
            if (await this.waitWhilePaused(jobId)) {
              job.status = 'stopped'
              this.addLog(jobId, 'Stopped by user')
              return
            }

            const m = byKey.get(t.fullPath)
            if (!m) {
              this.addLog(
                jobId,
                `  ✗ no face-mask output for ${t.filename}`,
              )
              job.failedImages += job.seedsPerImage
              job.doneImages += 1
              continue
            }
            if (m.faceMissed) {
              this.addLog(
                jobId,
                `  ⚠ face not detected: ${t.filename} (V2 skipped)`,
              )
              job.faceMissedImages += 1
              job.doneImages += 1
              continue
            }

            // 마스킹된 RGBA PNG 를 Comfy input/ 으로 한 번만 업로드 → 시드만
            // 바꿔서 V2 워크플로우를 N 회 호출 (입력당 출력 N 장).
            const stem = t.filename.replace(/\.[^.]+$/i, '')
            const uploadName = `liveher_inpaint_${Date.now()}_${sanitizeSegment(t.filename)}`
            let uploadedName = uploadName
            try {
              const uploaded = await comfy.uploadImage(
                m.buffer,
                uploadName,
                '',
                'input',
                true,
              )
              uploadedName = uploaded.name
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e)
              this.addLog(
                jobId,
                `  ✗ ComfyUI upload failed for ${t.filename}: ${msg}`,
              )
              job.failedImages += job.seedsPerImage
              job.doneImages += 1
              continue
            }

            for (let k = 0; k < job.seedsPerImage; k++) {
              if (await this.waitWhilePaused(jobId)) {
                job.status = 'stopped'
                this.addLog(jobId, 'Stopped by user')
                return
              }
              job.currentImageSeedIndex = k + 1

              // job.seed 가 명시돼 있으면 seed+k (재현 가능),
              // 아니면 매 호출 새로운 32-bit 랜덤 (V2 의 하드코딩 시드도 덮음).
              const seedForCall =
                job.seed !== null && Number.isFinite(job.seed)
                  ? job.seed + k
                  : randomSeed32()

              try {
                const result = await this.runOneSwap(
                  job,
                  uploadedName,
                  t.filename,
                  comfy,
                  resolvedInstanceId,
                  promptTemplate,
                  seedForCall,
                )
                if (!result) {
                  this.addLog(
                    jobId,
                    `  ! V2 returned no SaveImage output for ${t.filename} seed#${k + 1}`,
                  )
                  job.failedImages += 1
                  continue
                }
                const buf = await comfy.getImage(
                  result.filename,
                  result.subfolder ?? '',
                  result.type ?? 'output',
                )
                const baseName =
                  job.seedsPerImage > 1
                    ? `${stem}_swap_${String(k + 1).padStart(2, '0')}_seed-${seedForCall}`
                    : `${stem}_swap`
                const outName = ensureFilenameWithExt(
                  undefined,
                  'image/png',
                  result.filename,
                  baseName,
                )
                const fullPath = join(groupOut, outName)
                await writeFile(fullPath, buf)
                this.addLog(
                  jobId,
                  `  ✓ ${t.filename} → ${outName}${job.seedsPerImage > 1 ? ` (seed#${k + 1}/${job.seedsPerImage})` : ''}`,
                )
                job.savedImages += 1
              } catch (e) {
                const msg = e instanceof Error ? e.message : String(e)
                this.addLog(
                  jobId,
                  `  ✗ V2 failed for ${t.filename} seed#${k + 1}: ${msg}`,
                )
                job.failedImages += 1
              }
            }
            job.doneImages += 1
            job.currentImageSeedIndex = 0
          }
        }
      }

      job.status = 'completed'
      job.completedAt = new Date().toISOString()
      this.addLog(
        jobId,
        `Completed: saved=${job.savedImages}/${job.totalOutputs} V2 outputs · faceMissed inputs=${job.faceMissedImages} · failed V2 calls=${job.failedImages}${job.saveMaskedImages ? ` · masks saved=${job.savedMaskedImages}` : ''}`,
      )
    } catch (e) {
      job.status = 'failed'
      job.error = e instanceof Error ? e.message : String(e)
      this.addLog(jobId, `Failed: ${job.error}`)
    } finally {
      if (job.autoStopPod && podAcquired) {
        const podId = runPodService.extractPodIdFromUrl(resolvedUrl)
        if (podId) {
          const safe = podUsageTracker.release(podId)
          if (safe) {
            try {
              await runPodService.stopPod(podId)
              this.addLog(jobId, `RunPod ${podId} stopped`)
            } catch (e) {
              this.addLog(
                jobId,
                `RunPod stop failed: ${e instanceof Error ? e.message : e}`,
              )
            }
          }
        }
      }
    }
  }
}

export const faceSwapBatchService = new FaceSwapBatchService()
