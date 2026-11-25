import { mkdir, readdir, readFile, writeFile } from 'fs/promises'
import { extname, join } from 'path'
import { randomUUID } from 'node:crypto'
import { generateWan22I2vSpicy } from '../mulerouter/wan22I2vSpicy.js'
import { generateWan27I2vSpicy } from '../mulerouter/wan27I2vSpicy.js'
import { generateSeedanceFastI2v } from '../seedance/seedanceVideoClient.js'
import {
  downloadToBuffer,
  ensureDirectory,
  ensureFilenameWithExt,
} from './saveMedia.js'

/**
 * 성인용 영상 자동화 — auto-comfy `batch.service.ts` 의 압축 포팅.
 *  - 입력: `폴더/<pose>/img.png` 트리.
 *  - 각 이미지마다 `videosPerImage` 만큼 Wan 2.2 또는 Wan 2.7 Spicy I2V 를 호출.
 *  - 모든 호출은 **랜덤 시드** (Wan22 Spicy 서버측에서 자동 생성). 결정적 재현이
 *    필요한 시나리오가 아니라 다양성 위주 운영에 맞춰 설계.
 *  - 결과 mp4 를 `outputFolder/<pose>/` 로 저장.
 *
 * 차이점:
 *  - ComfyUI/RunPod/큐 매니저 의존부 없음 (서버측 API 호출만).
 *  - WebSocket 진행률 broadcast 없이 `status` JSON 폴링.
 */

/** 같은 폴더로 묶을 포즈 변형 — auto-comfy poseMapping 동일. */
const POSE_FOLDER_ALIAS: Record<string, string> = {
  SingleFootjob: 'Footjob',
  DoubleFootjob: 'Footjob',
  PaizuriNoTongue: 'Paizuri',
}

const VIDEO_IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.bmp',
])

function bufferToDataUri(params: {
  imageBuffer: Buffer
  originalName: string
  mimeHint: string
}): string {
  const ext = extname(params.originalName).toLowerCase()
  const mimeFromExt =
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
        ? 'image/webp'
        : ext === '.bmp'
          ? 'image/bmp'
          : ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : null
  const mime =
    (params.mimeHint && params.mimeHint.trim().startsWith('image/')
      ? params.mimeHint
      : null) ??
    mimeFromExt ??
    'image/jpeg'
  return `data:${mime};base64,${params.imageBuffer.toString('base64')}`
}

/** 성인용 영상 자동화에서 선택 가능한 MuleRouter Wan I2V 모델. */
export type AdultWanI2vModel = 'wan22' | 'wan27'

export type Wan22BatchDuration = 5 | 8
export type Wan22BatchResolution = '480p' | '720p'
export type Wan27BatchResolution = '720p' | '1080p'

export interface ImageTask {
  poseName: string
  imagePath: string
  imageName: string
}

export interface BatchJob {
  id: string
  folderPath: string
  outputFolderPath: string
  prefixPrompt: string
  /** 입력 이미지 1장당 호출할 Wan Spicy I2V 횟수 (모두 랜덤 시드). */
  videosPerImage: number
  wanModel: AdultWanI2vModel
  /** Wan 2.2: 5 또는 8. Wan 2.7: 2–15. */
  duration: number
  resolution: Wan22BatchResolution | Wan27BatchResolution
  status: 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'stopped'
  currentImageIndex: number
  totalImages: number
  currentVideoIndex: number
  totalVideos: number
  createdAt: string
  completedAt?: string
  error?: string
  logs: string[]
}

interface PoseEntry {
  prompt: string
  negativePrompt?: string
}

class AdultVideoBatchService {
  private jobs = new Map<string, BatchJob>()
  private paused = new Map<string, boolean>()
  private stopped = new Map<string, boolean>()
  private poseConfig: Record<string, PoseEntry> = {}
  private poseConfigLoaded = false

  /** lazy 로드 — 라우트에서 첫 사용 시점에 로드. */
  async ensurePoseConfig(filePath: string): Promise<void> {
    if (this.poseConfigLoaded) return
    try {
      const raw = await readFile(filePath, 'utf-8')
      this.poseConfig = JSON.parse(raw) as Record<string, PoseEntry>
      this.poseConfigLoaded = true
    } catch (e) {
      console.error('[adultVideoBatch] pose config load failed:', e)
      this.poseConfig = {}
      this.poseConfigLoaded = true
    }
  }

  getPoseNames(): string[] {
    return Object.keys(this.poseConfig)
  }

  /**
   * 업로드 1장 + 포즈별 프롬프트로 Wan Spicy I2V 1회 (배치와 동일한 프롬프트 규약).
   * 결과 mp4 바이너리만 반환 (디스크 저장 없음).
   */
  async runSingleUploaded(params: {
    imageBuffer: Buffer
    originalName: string
    mimeHint: string
    poseName: string
    prefixPrompt: string
    wanModel: AdultWanI2vModel
    duration: number
    resolution: Wan22BatchResolution | Wan27BatchResolution
    /** Wan 2.2: last_image 사용. */
    useLastFrame?: boolean
    /** 있으면 그걸 last_image 로, 없으면 first 와 동일. */
    lastFrameBuffer?: Buffer
    lastFrameOriginalName?: string
    lastFrameMimeHint?: string
  }): Promise<{ buffer: Buffer; seed: number }> {
    const { dataUri, combined, negativePrompt } = this.prepareSingleUpload(
      params,
    )
    const lastFrame =
      params.wanModel === 'wan22' && params.useLastFrame
        ? params.lastFrameBuffer
          ? bufferToDataUri({
              imageBuffer: params.lastFrameBuffer,
              originalName: params.lastFrameOriginalName || 'last.png',
              mimeHint: params.lastFrameMimeHint ?? '',
            })
          : dataUri
        : null

    const result =
      params.wanModel === 'wan27'
        ? await generateWan27I2vSpicy({
            image: dataUri,
            prompt: combined,
            duration: params.duration,
            resolution: params.resolution as Wan27BatchResolution,
            seed: null,
            negativePrompt,
          })
        : await generateWan22I2vSpicy({
            image: dataUri,
            prompt: combined,
            duration: params.duration as Wan22BatchDuration,
            resolution: params.resolution as Wan22BatchResolution,
            seed: null,
            lastFrame,
          })

    const url = result.videoUrls[0]
    if (!url) throw new Error('upstream returned no video url')
    const dl = await downloadToBuffer(url)
    return {
      buffer: dl.buffer,
      seed: typeof result.seed === 'number' ? result.seed : 0,
    }
  }

  /**
   * 업로드 1장 → Seedance 2.0 Fast I2V.
   * `useLastFrame` 이 true면 같은 이미지를 last_frame에도 넣음.
   * `useNegativePrompt` 가 true면 포즈 JSON negativePrompt를 텍스트에 이어 붙임.
   * 720p, ratio는 9:16 또는 4:3. watermark=false, generate_audio=false.
   */
  async runSingleSeedanceUploaded(params: {
    imageBuffer: Buffer
    originalName: string
    mimeHint: string
    poseName: string
    prefixPrompt: string
    duration: number
    useLastFrame?: boolean
    useNegativePrompt?: boolean
    ratio?: '9:16' | '4:3'
  }): Promise<{ buffer: Buffer; seed: number }> {
    const { dataUri, combined, negativePrompt } = this.prepareSingleUpload(params)
    const { videoUrl } = await generateSeedanceFastI2v({
      imageDataUri: dataUri,
      prompt: combined,
      duration: params.duration,
      useLastFrame: params.useLastFrame,
      negativePrompt: params.useNegativePrompt ? negativePrompt : undefined,
      ratio: params.ratio,
    })
    const dl = await downloadToBuffer(videoUrl)
    return { buffer: dl.buffer, seed: 0 }
  }

  private prepareSingleUpload(params: {
    imageBuffer: Buffer
    originalName: string
    mimeHint: string
    poseName: string
    prefixPrompt: string
  }): { dataUri: string; combined: string; negativePrompt?: string } {
    const poseMeta = this.poseConfig[params.poseName]
    if (!poseMeta) {
      throw new Error(`unknown pose: ${params.poseName}`)
    }
    const posePrompt = poseMeta.prompt ?? ''
    const fullPrompt = [params.prefixPrompt, posePrompt]
      .map((s) => s.trim())
      .filter(Boolean)
      .join(', ')

    const dataUri = bufferToDataUri(params)
    const negativePrompt = poseMeta.negativePrompt?.trim() || undefined
    const combined =
      fullPrompt || posePrompt.trim() || params.prefixPrompt.trim() || ''
    return { dataUri, combined, negativePrompt }
  }

  private addLog(jobId: string, message: string): void {
    const job = this.jobs.get(jobId)
    if (!job) return
    const line = `[${new Date().toISOString()}] ${message}`
    job.logs.push(line)
    console.log(`[adult-video-batch ${jobId.slice(0, 8)}] ${message}`)
  }

  async scanFolder(folderPath: string): Promise<ImageTask[]> {
    const tasks: ImageTask[] = []
    const entries = await readdir(folderPath, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const poseName = entry.name
      const poseFolder = join(folderPath, poseName)
      let files: string[] = []
      try {
        files = await readdir(poseFolder)
      } catch {
        continue
      }
      for (const file of files) {
        const ext = extname(file).toLowerCase()
        if (!VIDEO_IMAGE_EXTS.has(ext)) continue
        tasks.push({
          poseName,
          imagePath: join(poseFolder, file),
          imageName: file,
        })
      }
    }
    return tasks
  }

  async createJob(params: {
    folderPath: string
    outputFolderPath: string
    prefixPrompt: string
    videosPerImage: number
    wanModel: AdultWanI2vModel
    duration: number
    resolution: string
  }): Promise<BatchJob> {
    const tasks = await this.scanFolder(params.folderPath)
    const videosPerImage = Math.max(
      1,
      Math.min(6, Math.floor(params.videosPerImage)),
    )
    const wanModel: AdultWanI2vModel =
      params.wanModel === 'wan27' ? 'wan27' : 'wan22'

    let duration = Math.floor(Number(params.duration))
    let resolution: Wan22BatchResolution | Wan27BatchResolution

    if (wanModel === 'wan22') {
      duration = duration === 8 ? 8 : 5
      resolution = params.resolution === '720p' ? '720p' : '480p'
    } else {
      if (!Number.isFinite(duration)) duration = 5
      duration = Math.max(2, Math.min(15, duration))
      resolution = params.resolution === '1080p' ? '1080p' : '720p'
    }

    const job: BatchJob = {
      id: randomUUID(),
      folderPath: params.folderPath,
      outputFolderPath: params.outputFolderPath,
      prefixPrompt: params.prefixPrompt,
      videosPerImage,
      wanModel,
      duration,
      resolution,
      status: 'pending',
      currentImageIndex: 0,
      totalImages: tasks.length,
      currentVideoIndex: 0,
      totalVideos: tasks.length * videosPerImage,
      createdAt: new Date().toISOString(),
      logs: [],
    }
    this.jobs.set(job.id, job)
    this.paused.set(job.id, false)
    this.stopped.set(job.id, false)
    this.addLog(
      job.id,
      `Created batch job (${wanModel}): ${tasks.length} images × ${videosPerImage} random-seed videos · ${duration}s · ${resolution}`,
    )
    return job
  }

  /** 백그라운드로 실행 시작 (Promise 반환은 즉시). */
  startJob(jobId: string): void {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error(`Job ${jobId} not found`)
    if (job.status === 'running') {
      throw new Error(`Job ${jobId} is already running`)
    }
    void this.runJob(jobId)
  }

  pauseJob(jobId: string): void {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error(`Job ${jobId} not found`)
    if (job.status !== 'running') {
      throw new Error(`Job ${jobId} is not running`)
    }
    this.paused.set(jobId, true)
    job.status = 'paused'
    this.addLog(jobId, 'Paused')
  }

  resumeJob(jobId: string): void {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error(`Job ${jobId} not found`)
    if (job.status !== 'paused') {
      throw new Error(`Job ${jobId} is not paused`)
    }
    this.paused.set(jobId, false)
    job.status = 'running'
    this.addLog(jobId, 'Resumed')
  }

  stopJob(jobId: string): void {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error(`Job ${jobId} not found`)
    this.stopped.set(jobId, true)
    this.paused.set(jobId, false)
    if (job.status !== 'completed' && job.status !== 'failed') {
      job.status = 'stopped'
    }
    this.addLog(jobId, 'Stop requested')
  }

  getJob(jobId: string): BatchJob | undefined {
    return this.jobs.get(jobId)
  }

  getAllJobs(): BatchJob[] {
    return Array.from(this.jobs.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    )
  }

  private async runJob(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId)
    if (!job) return

    job.status = 'running'
    this.addLog(jobId, 'Run start')

    try {
      const tasks = await this.scanFolder(job.folderPath)
      job.totalImages = tasks.length
      job.totalVideos = tasks.length * job.videosPerImage

      for (let i = 0; i < tasks.length; i++) {
        while (this.paused.get(jobId)) {
          await this.sleep(1000)
        }
        if (this.stopped.get(jobId)) {
          job.status = 'stopped'
          this.addLog(jobId, 'Stopped by user')
          return
        }

        const task = tasks[i]
        job.currentImageIndex = i + 1
        this.addLog(
          jobId,
          `Image ${i + 1}/${tasks.length}: ${task.poseName}/${task.imageName}`,
        )
        await this.processImage(jobId, task)
      }

      job.status = 'completed'
      job.completedAt = new Date().toISOString()
      this.addLog(jobId, 'Completed')
    } catch (e) {
      job.status = 'failed'
      job.error = e instanceof Error ? e.message : String(e)
      this.addLog(jobId, `Failed: ${job.error}`)
    }
  }

  private async processImage(jobId: string, task: ImageTask): Promise<void> {
    const job = this.jobs.get(jobId)
    if (!job) return

    const folderName = POSE_FOLDER_ALIAS[task.poseName] ?? task.poseName
    const poseOutput = join(job.outputFolderPath, folderName)
    await mkdir(poseOutput, { recursive: true })

    const pose = this.poseConfig[task.poseName]
    const posePrompt = pose?.prompt ?? ''
    const fullPrompt = [job.prefixPrompt, posePrompt]
      .map((s) => s.trim())
      .filter(Boolean)
      .join(', ')

    const existing = await readdir(poseOutput).catch(() => [] as string[])
    const existingCount = existing.filter((f) =>
      f.toLowerCase().endsWith('.mp4'),
    ).length

    // 이미지 → data URI (mulerouter 입력 형식).
    const buf = await readFile(task.imagePath)
    const ext = extname(task.imageName).toLowerCase()
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.webp'
          ? 'image/webp'
          : ext === '.bmp'
            ? 'image/bmp'
            : 'image/jpeg'
    const dataUri = `data:${mime};base64,${buf.toString('base64')}`

    const videosPerImage = job.videosPerImage
    for (let i = 0; i < videosPerImage; i++) {
      while (this.paused.get(jobId)) {
        await this.sleep(1000)
      }
      if (this.stopped.get(jobId)) return

      job.currentVideoIndex = i + 1

      this.addLog(
        jobId,
        `  → video ${i + 1}/${videosPerImage} (random seed)`,
      )

      try {
        const result =
          job.wanModel === 'wan27'
            ? await generateWan27I2vSpicy({
                image: dataUri,
                prompt: fullPrompt || posePrompt || job.prefixPrompt,
                duration: job.duration,
                resolution: job.resolution as Wan27BatchResolution,
                seed: null,
              })
            : await generateWan22I2vSpicy({
                image: dataUri,
                prompt: fullPrompt || posePrompt || job.prefixPrompt,
                duration: job.duration as Wan22BatchDuration,
                resolution: job.resolution as Wan22BatchResolution,
                seed: null,
              })
        const url = result.videoUrls[0]
        if (!url) {
          this.addLog(jobId, `  ! upstream returned no video url`)
          continue
        }
        const seq = existingCount + i + 1
        const baseName = `${folderName}_${String(seq).padStart(5, '0')}_seed-${result.seed}`
        const { buffer, contentType } = await downloadToBuffer(url)
        const finalName = ensureFilenameWithExt(
          undefined,
          contentType ?? 'video/mp4',
          url,
          baseName,
        )
        await ensureDirectory(poseOutput)
        const fullPath = join(poseOutput, finalName)
        await writeFile(fullPath, buffer)
        this.addLog(jobId, `  ✓ saved ${finalName}`)
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        this.addLog(jobId, `  ✗ video ${i + 1} failed: ${msg}`)
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms))
  }
}

export const adultVideoBatchService = new AdultVideoBatchService()
