import { mkdir, readdir, readFile, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import { extname, join } from 'path'
import { randomUUID } from 'node:crypto'
import {
  getArkApiKey,
  getBytePlusApiBase,
  getSeedreamApiModel,
} from '../config.js'
import { generateSeedreamFaceSwapImage } from '../seedream/seedreamClient.js'
import {
  ensureDirectory,
  ensureFilenameWithExt,
  sanitizeSegment,
  downloadToBuffer,
} from './saveMedia.js'
import {
  isFaceMaskAvailable,
  runFaceMaskBatch,
  type FaceMaskInput,
  type FaceMaskOutput,
} from './faceMaskRunner.js'
import {
  FACE_SWAP_SEEDREAM_PROMPT,
  FACE_SWAP_SEEDREAM_SIZE,
  FACE_SWAP_SEEDREAM_WATERMARK,
  composeFaceSwapSeeDreamPrompt,
  listLoraReferenceFilenames,
  loadRandomLoraReferenceDataUrl,
  maskBufferToDataUrlPng,
  poseGroupToLoraSubdir,
} from './faceSwapSeeDream.js'

/**
 * 폴더 자동 Face-Swap (SeeDream 4.5 이중 이미지).
 *
 *  - 마스킹: `face_mask.py` + `_mask` 캐시 — 기존과 동일.
 *  - 생성: 로라 제작용 이미지셋 `front` / `side` / `back` 중 포즈에 맞는 폴더 1장 +
 *    마스크 RGBA → SeeDream → `outputDir` (성인용 이미지) 에 저장.
 */

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp'])

/** Ark 문서는 `WxH` 소문자 `x`; 호환용 `W*H` → `WxH`. */
function normalizeSeedreamSize(size: string): string {
  return size.trim().replace(/\s/g, '').replace(/\*/g, 'x')
}

function maskCacheFileName(sourceFilename: string): string {
  const stem = sourceFilename.replace(/\.[^.]+$/i, '')
  return `${stem}__mask.png`
}

export interface FaceSwapBatchParams {
  inputDir: string
  outputDir: string
  /** 스팟의 `로라 제작용 이미지셋` 절대 경로 — 그 아래 `front`/`side`/`back`. */
  loraDatasetDir: string
  soft: boolean
  chunkSize?: number
  seedsPerImage?: number
  saveMaskedImages?: boolean
  /** 비우거나 생략 시 `FACE_SWAP_SEEDREAM_PROMPT`. */
  seedreamPrompt?: string
  seedreamPromptPrefix?: string
  seedreamPromptSuffix?: string
  /** Ark `size` (예: `3040x5504`). 생략 시 `FACE_SWAP_SEEDREAM_SIZE`. */
  seedreamSize?: string
  /** Ark `watermark`. 생략 시 `FACE_SWAP_SEEDREAM_WATERMARK`. */
  seedreamWatermark?: boolean
}

export interface FaceSwapBatchJob {
  id: string
  inputDir: string
  outputDir: string
  loraDatasetDir: string
  soft: boolean
  chunkSize: number
  seedsPerImage: number
  seedreamSize: string
  seedreamWatermark: boolean
  seedreamPromptPrefix: string
  seedreamPromptCore: string
  seedreamPromptSuffix: string
  seedreamPromptComposed: string
  saveMaskedImages: boolean
  savedMaskedImages: number
  status: 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'stopped'
  totalImages: number
  doneImages: number
  maskedImages: number
  faceMissedImages: number
  savedImages: number
  failedImages: number
  totalOutputs: number
  currentImageSeedIndex: number
  groups: string[]
  createdAt: string
  completedAt?: string
  error?: string
  logs: string[]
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

  private async scanInput(inputDir: string): Promise<{
    groups: Map<string, ImageTask[]>
  }> {
    if (!existsSync(inputDir))
      throw new Error(`inputDir does not exist: ${inputDir}`)

    const entries = await readdir(inputDir, { withFileTypes: true })
    const directories = entries.filter((e) => e.isDirectory())
    const groups = new Map<string, ImageTask[]>()

    if (directories.length > 0) {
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
            buffer: Buffer.alloc(0),
          })
        }
        if (tasks.length > 0) groups.set(groupName, tasks)
      }
    } else {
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

    const loraDatasetDir = params.loraDatasetDir?.trim() ?? ''
    if (!loraDatasetDir)
      throw new Error('loraDatasetDir is required (로라 제작용 이미지셋 경로)')
    if (!existsSync(loraDatasetDir))
      throw new Error(`loraDatasetDir does not exist: ${loraDatasetDir}`)

    const { groups } = await this.scanInput(params.inputDir)
    const totalImages = Array.from(groups.values()).reduce(
      (n, list) => n + list.length,
      0,
    )

    const seedsPerImage = Math.max(
      1,
      Math.min(6, Math.floor(params.seedsPerImage ?? 1)),
    )

    const coreRaw = params.seedreamPrompt?.trim() ?? ''
    const seedreamPromptCore =
      coreRaw.length > 0 ? coreRaw : FACE_SWAP_SEEDREAM_PROMPT
    const seedreamPromptPrefix = params.seedreamPromptPrefix?.trim() ?? ''
    const seedreamPromptSuffix = params.seedreamPromptSuffix?.trim() ?? ''
    const seedreamPromptComposed = composeFaceSwapSeeDreamPrompt({
      prefix: seedreamPromptPrefix || undefined,
      core: seedreamPromptCore,
      suffix: seedreamPromptSuffix || undefined,
    })
    const sizeRaw = params.seedreamSize?.trim() ?? ''
    const seedreamSize =
      sizeRaw.length > 0 ? normalizeSeedreamSize(sizeRaw) : FACE_SWAP_SEEDREAM_SIZE
    const seedreamWatermark =
      params.seedreamWatermark !== undefined
        ? params.seedreamWatermark
        : FACE_SWAP_SEEDREAM_WATERMARK

    const job: FaceSwapBatchJob = {
      id: randomUUID(),
      inputDir: params.inputDir,
      outputDir: params.outputDir,
      loraDatasetDir,
      soft: params.soft,
      chunkSize: Math.max(1, Math.min(32, Math.floor(params.chunkSize ?? 8))),
      seedsPerImage,
      seedreamSize,
      seedreamWatermark,
      seedreamPromptPrefix,
      seedreamPromptCore,
      seedreamPromptSuffix,
      seedreamPromptComposed,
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
    this.addLog(
      job.id,
      `Created (SeeDream): ${job.groups.length} group(s), ${totalImages} image(s) × ${seedsPerImage} = ${job.totalOutputs} generation(s). loraDataset=${loraDatasetDir} size=${seedreamSize} watermark=${seedreamWatermark} promptChars=${seedreamPromptComposed.length}${job.saveMaskedImages ? ' · mask save=on' : ''}`,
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

  private async waitWhilePaused(jobId: string): Promise<boolean> {
    while (this.paused.get(jobId)) await this.sleep(500)
    return Boolean(this.stopped.get(jobId))
  }

  private async runJob(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId)
    if (!job) return
    job.status = 'running'
    this.addLog(jobId, 'Run start (SeeDream)')

    try {
      const apiKey = getArkApiKey()
      if (!apiKey)
        throw new Error('ARK_API_KEY is not configured (SeeDream)')
      const apiBase = getBytePlusApiBase()
      const model = getSeedreamApiModel()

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

        const angle = poseGroupToLoraSubdir(groupName)
        let refPool: string[]
        try {
          refPool = await listLoraReferenceFilenames(job.loraDatasetDir, angle)
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          this.addLog(
            jobId,
            `Group "${groupName}": ✗ cannot list lora ref (${angle}): ${msg}`,
          )
          job.failedImages += tasks.length * job.seedsPerImage
          job.doneImages += tasks.length
          continue
        }
        if (refPool.length === 0) {
          this.addLog(
            jobId,
            `Group "${groupName}": ✗ no images in lora ref folder (${angle})`,
          )
          job.failedImages += tasks.length * job.seedsPerImage
          job.doneImages += tasks.length
          continue
        }

        const isFlatSingle = job.groups.length === 1 && groupName === '_flat'
        const groupOut = isFlatSingle
          ? job.outputDir
          : join(job.outputDir, sanitizeSegment(groupName))
        await mkdir(groupOut, { recursive: true })
        const maskGroupOut = isFlatSingle
          ? join(job.outputDir, '_mask')
          : join(job.outputDir, '_mask', sanitizeSegment(groupName))
        if (job.saveMaskedImages) {
          await mkdir(maskGroupOut, { recursive: true })
        }
        this.addLog(
          jobId,
          `Group "${groupName}": ${tasks.length} image(s) → ${groupOut} · lora ref=${angle} (${refPool.length} files, random per swap)${job.saveMaskedImages ? ` (mask → ${maskGroupOut})` : ''}`,
        )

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
          const chunkLabel = Math.floor(i / chunkSize) + 1

          const cachedByPath = new Map<string, FaceMaskOutput>()
          const needMaskInputs: FaceMaskInput[] = []
          for (const t of chunk) {
            const cachePath = join(maskGroupOut, maskCacheFileName(t.filename))
            if (existsSync(cachePath)) {
              try {
                const buf = await readFile(cachePath)
                if (buf.length > 0) {
                  cachedByPath.set(t.fullPath, {
                    key: t.fullPath,
                    buffer: buf,
                    faceMissed: false,
                  })
                  continue
                }
              } catch {
                /* use face_mask.py */
              }
            }
            needMaskInputs.push({
              key: t.fullPath,
              filename: t.filename,
              buffer: t.buffer,
            })
          }

          const cacheHitCount = cachedByPath.size
          const parts: string[] = [`${chunk.length} image(s)`]
          if (cacheHitCount > 0) parts.push(`${cacheHitCount} from _mask`)
          if (needMaskInputs.length > 0)
            parts.push(`face_mask.py × ${needMaskInputs.length}`)
          else if (cacheHitCount === chunk.length) parts.push('all cached')
          this.addLog(
            jobId,
            `  face-mask chunk ${chunkLabel}: ${parts.join(' · ')}`,
          )

          let masked: FaceMaskOutput[] = []
          if (needMaskInputs.length > 0) {
            try {
              masked = await runFaceMaskBatch(needMaskInputs, {
                soft: job.soft,
                chunkSize: needMaskInputs.length,
              })
              job.maskedImages += masked.length
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e)
              this.addLog(jobId, `  ✗ face-mask chunk failed: ${msg}`)
              job.failedImages += chunk.length * job.seedsPerImage
              job.doneImages += chunk.length
              continue
            }
          }
          job.maskedImages += cacheHitCount

          const byKey = new Map<string, FaceMaskOutput>()
          for (const m of cachedByPath.values()) byKey.set(m.key, m)
          for (const m of masked) byKey.set(m.key, m)

          if (job.saveMaskedImages) {
            for (const m of masked) {
              if (m.faceMissed) continue
              const baseT = chunk.find((t) => t.fullPath === m.key)
              if (!baseT) continue
              const maskPath = join(
                maskGroupOut,
                maskCacheFileName(baseT.filename),
              )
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
                `  ⚠ face not detected: ${t.filename} (SeeDream skipped)`,
              )
              job.faceMissedImages += 1
              job.doneImages += 1
              continue
            }

            const stem = t.filename.replace(/\.[^.]+$/i, '')
            const maskDataUrl = maskBufferToDataUrlPng(m.buffer)

            for (let k = 0; k < job.seedsPerImage; k++) {
              if (await this.waitWhilePaused(jobId)) {
                job.status = 'stopped'
                this.addLog(jobId, 'Stopped by user')
                return
              }
              job.currentImageSeedIndex = k + 1

              try {
                const refDataUrl = await loadRandomLoraReferenceDataUrl(
                  job.loraDatasetDir,
                  angle,
                  refPool,
                )
                const { imageUrls } = await generateSeedreamFaceSwapImage({
                  apiBase,
                  apiKey,
                  model,
                  referenceImageUrlFirst: refDataUrl,
                  referenceImageUrlSecond: maskDataUrl,
                  prompt: job.seedreamPromptComposed,
                  size: job.seedreamSize,
                  watermark: job.seedreamWatermark,
                })
                const url = imageUrls[0]
                if (!url) {
                  this.addLog(
                    jobId,
                    `  ! SeeDream returned no URL for ${t.filename} #${k + 1}`,
                  )
                  job.failedImages += 1
                  continue
                }
                const { buffer: buf } = await downloadToBuffer(url)
                const baseName =
                  job.seedsPerImage > 1
                    ? `${stem}_swap_${String(k + 1).padStart(2, '0')}`
                    : `${stem}_swap`
                const outName = ensureFilenameWithExt(
                  undefined,
                  'image/png',
                  'out.png',
                  baseName,
                )
                const fullPath = join(groupOut, outName)
                await writeFile(fullPath, buf)
                this.addLog(
                  jobId,
                  `  ✓ ${t.filename} → ${outName}${job.seedsPerImage > 1 ? ` (#${k + 1}/${job.seedsPerImage})` : ''}`,
                )
                job.savedImages += 1
              } catch (e) {
                const msg = e instanceof Error ? e.message : String(e)
                this.addLog(
                  jobId,
                  `  ✗ SeeDream failed for ${t.filename} #${k + 1}: ${msg}`,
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
        `Completed: saved=${job.savedImages}/${job.totalOutputs} · faceMissed inputs=${job.faceMissedImages} · failed calls=${job.failedImages}${job.saveMaskedImages ? ` · masks saved=${job.savedMaskedImages}` : ''}`,
      )
    } catch (e) {
      job.status = 'failed'
      job.error = e instanceof Error ? e.message : String(e)
      this.addLog(jobId, `Failed: ${job.error}`)
    }
  }
}

export const faceSwapBatchService = new FaceSwapBatchService()
