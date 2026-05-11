import { mkdir, readdir, readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import { randomUUID } from 'node:crypto'
import {
  generateZImageSpicy,
  parseSizeToDimensions,
} from '../mulerouter/zImageSpicy.js'
import {
  downloadToBuffer,
  ensureDirectory,
  ensureFilenameWithExt,
  sanitizeSegment,
} from './saveMedia.js'

/**
 * 성인 레퍼런스 자동화 — auto-comfy `image-batch.service.ts` 의 LiveHer 변종.
 *  - Comfy/LoRA 없음. 대신 Alibaba Z-Image Spicy 호출.
 *  - 입력: 사용자가 체크한 포즈 키 목록 + JSON `adult-pose-prompts.json` 의 프롬프트.
 *  - 각 포즈마다 `seedsPerPose` 개의 이미지를 생성해 `<outputDir>/<pose>/` 로 저장.
 *
 * 시드 모드:
 *  - `random` : 매 호출 mulerouter 가 임의 시드 부여 (요청 시 seed 미전송).
 *  - `fixed`  : `FIXED_SEEDS` prefix 시드 (재현용). seedsPerPose > FIXED_SEEDS.length 면 초과분 random.
 */

const FIXED_SEEDS = [625130800, 625130801, 625130802, 625130803, 625130804] as const

interface PoseEntry {
  prompt: string
  negativePrompt?: string
}

export type SeedMode = 'random' | 'fixed'

export interface AdultRefBatchParams {
  characterPrefix: string
  commonSuffix: string
  poses: string[]
  seedsPerPose: number
  size: string
  outputDir: string
  seedMode: SeedMode
}

export interface AdultRefBatchJob {
  id: string
  characterPrefix: string
  commonSuffix: string
  poses: string[]
  seedsPerPose: number
  size: string
  outputDir: string
  seedMode: SeedMode
  status: 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'stopped'
  currentPoseIndex: number
  totalPoses: number
  currentSeedIndex: number
  totalImages: number
  createdAt: string
  completedAt?: string
  error?: string
  logs: string[]
}

class AdultRefBatchService {
  private jobs = new Map<string, AdultRefBatchJob>()
  private paused = new Map<string, boolean>()
  private stopped = new Map<string, boolean>()
  private poseConfig: Record<string, PoseEntry> = {}
  private poseConfigLoaded = false

  async ensurePoseConfig(filePath: string): Promise<void> {
    if (this.poseConfigLoaded) return
    try {
      const raw = await readFile(filePath, 'utf-8')
      this.poseConfig = JSON.parse(raw) as Record<string, PoseEntry>
      this.poseConfigLoaded = true
    } catch (e) {
      console.error('[adultRefBatch] pose config load failed:', e)
      this.poseConfig = {}
      this.poseConfigLoaded = true
    }
  }

  getPoseNames(): string[] {
    return Object.keys(this.poseConfig)
  }

  private addLog(jobId: string, message: string): void {
    const job = this.jobs.get(jobId)
    if (!job) return
    const line = `[${new Date().toISOString()}] ${message}`
    job.logs.push(line)
    console.log(`[adult-ref-batch ${jobId.slice(0, 8)}] ${message}`)
  }

  createJob(params: AdultRefBatchParams): AdultRefBatchJob {
    const seedsPerPose = Math.max(1, Math.min(10, Math.floor(params.seedsPerPose) || 1))
    const job: AdultRefBatchJob = {
      id: randomUUID(),
      characterPrefix: params.characterPrefix,
      commonSuffix: params.commonSuffix,
      poses: params.poses,
      seedsPerPose,
      size: params.size,
      outputDir: params.outputDir,
      seedMode: params.seedMode,
      status: 'pending',
      currentPoseIndex: 0,
      totalPoses: params.poses.length,
      currentSeedIndex: 0,
      totalImages: params.poses.length * seedsPerPose,
      createdAt: new Date().toISOString(),
      logs: [],
    }
    this.jobs.set(job.id, job)
    this.paused.set(job.id, false)
    this.stopped.set(job.id, false)
    this.addLog(
      job.id,
      `Created adult-ref batch: ${params.poses.length} poses × ${seedsPerPose} images (mode=${params.seedMode})`,
    )
    return job
  }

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

  getJob(jobId: string): AdultRefBatchJob | undefined {
    return this.jobs.get(jobId)
  }

  getAllJobs(): AdultRefBatchJob[] {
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
      const { width, height } = parseSizeToDimensions(job.size)
      await ensureDirectory(job.outputDir)

      for (let p = 0; p < job.poses.length; p++) {
        while (this.paused.get(jobId)) {
          await this.sleep(1000)
        }
        if (this.stopped.get(jobId)) {
          job.status = 'stopped'
          this.addLog(jobId, 'Stopped by user')
          return
        }

        const poseKey = job.poses[p]
        job.currentPoseIndex = p + 1
        const pose = this.poseConfig[poseKey]
        if (!pose) {
          this.addLog(jobId, `Pose '${poseKey}' missing in config — skipping`)
          continue
        }
        const folderName = sanitizeSegment(poseKey)
        const poseDir = join(job.outputDir, folderName)
        await mkdir(poseDir, { recursive: true })

        const existing = await readdir(poseDir).catch(() => [] as string[])
        const existingCount = existing.filter((f) =>
          /\.(png|jpe?g|webp|bmp)$/i.test(f),
        ).length

        const fullPrompt = [job.characterPrefix, pose.prompt, job.commonSuffix]
          .map((s) => s?.trim() ?? '')
          .filter(Boolean)
          .join('\n')

        this.addLog(
          jobId,
          `Pose ${p + 1}/${job.poses.length}: ${poseKey} → ${job.seedsPerPose} image(s)`,
        )

        for (let s = 0; s < job.seedsPerPose; s++) {
          while (this.paused.get(jobId)) {
            await this.sleep(1000)
          }
          if (this.stopped.get(jobId)) {
            job.status = 'stopped'
            this.addLog(jobId, 'Stopped by user')
            return
          }

          job.currentSeedIndex = p * job.seedsPerPose + s + 1

          const useFixed =
            job.seedMode === 'fixed' && s < FIXED_SEEDS.length
          const seed = useFixed ? FIXED_SEEDS[s] : null
          const label = useFixed
            ? `fixed#${s + 1}`
            : `random#${s - (job.seedMode === 'fixed' ? FIXED_SEEDS.length : 0) + 1}`

          this.addLog(
            jobId,
            `  → image ${s + 1}/${job.seedsPerPose} (${label}, seed=${seed ?? 'random'})`,
          )

          try {
            const result = await generateZImageSpicy({
              prompt: fullPrompt || pose.prompt,
              width,
              height,
              seed,
            })
            const url = result.imageUrls[0]
            if (!url) {
              this.addLog(jobId, `  ! upstream returned no image url`)
              continue
            }
            const seq = existingCount + s + 1
            const baseName = `${folderName}_${String(seq).padStart(5, '0')}_seed-${result.seed}`
            const { buffer, contentType } = await downloadToBuffer(url)
            const finalName = ensureFilenameWithExt(
              undefined,
              contentType ?? 'image/png',
              url,
              baseName,
            )
            const fullPath = join(poseDir, finalName)
            await writeFile(fullPath, buffer)
            this.addLog(jobId, `  ✓ saved ${finalName}`)
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e)
            this.addLog(jobId, `  ✗ image ${s + 1} failed: ${msg}`)
          }
        }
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

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms))
  }
}

export const adultRefBatchService = new AdultRefBatchService()
