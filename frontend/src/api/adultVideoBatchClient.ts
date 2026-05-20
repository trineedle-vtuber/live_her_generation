/**
 * 성인용 영상 자동화 — 백엔드 `/api/liveher/adult-video-batch/*` 호출 래퍼.
 * auto-comfy `batch-client.ts` 의 LiveHer 버전.
 */

export interface BatchImageTask {
  poseName: string
  imagePath: string
  imageName: string
}

export type BatchStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'stopped'

export type AdultWanI2vModel = 'wan22' | 'wan27'

export interface BatchJob {
  id: string
  folderPath: string
  outputFolderPath: string
  prefixPrompt: string
  /** 입력 1장당 호출 횟수 (1–6, 모두 랜덤 시드). */
  videosPerImage: number
  wanModel: AdultWanI2vModel
  /** Wan 2.2: 5 | 8. Wan 2.7: 2–15 */
  duration: number
  resolution: '480p' | '720p' | '1080p'
  status: BatchStatus
  currentImageIndex: number
  totalImages: number
  currentVideoIndex: number
  totalVideos: number
  createdAt: string
  completedAt?: string
  error?: string
  logs: string[]
}

export interface StartParams {
  folderPath: string
  outputFolderPath: string
  prefixPrompt: string
  videosPerImage: number
  wanModel: AdultWanI2vModel
  duration: number
  resolution: '480p' | '720p' | '1080p'
}

const ROOT = '/api/liveher/adult-video-batch'

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text()
  let data: unknown
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { error: text }
  }
  if (!res.ok) {
    const err =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${res.status}`
    throw new Error(err)
  }
  return data as T
}

class AdultVideoBatchClient {
  async scanFolder(folderPath: string): Promise<BatchImageTask[]> {
    const res = await fetch(`${ROOT}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folderPath }),
    })
    const data = await readJson<{
      success: boolean
      images?: BatchImageTask[]
    }>(res)
    return data.images ?? []
  }

  async start(params: StartParams): Promise<BatchJob> {
    const res = await fetch(`${ROOT}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    })
    const data = await readJson<{ success: boolean; job: BatchJob }>(res)
    return data.job
  }

  async pause(jobId: string): Promise<void> {
    const res = await fetch(`${ROOT}/${encodeURIComponent(jobId)}/pause`, {
      method: 'POST',
    })
    await readJson<{ success: boolean }>(res)
  }

  async resume(jobId: string): Promise<void> {
    const res = await fetch(`${ROOT}/${encodeURIComponent(jobId)}/resume`, {
      method: 'POST',
    })
    await readJson<{ success: boolean }>(res)
  }

  async stop(jobId: string): Promise<void> {
    const res = await fetch(`${ROOT}/${encodeURIComponent(jobId)}/stop`, {
      method: 'POST',
    })
    await readJson<{ success: boolean }>(res)
  }

  async getStatus(jobId: string): Promise<BatchJob> {
    const res = await fetch(`${ROOT}/${encodeURIComponent(jobId)}/status`)
    const data = await readJson<{ success: boolean; job: BatchJob }>(res)
    return data.job
  }

  async getJobs(): Promise<BatchJob[]> {
    const res = await fetch(`${ROOT}/jobs`)
    const data = await readJson<{ success: boolean; jobs: BatchJob[] }>(res)
    return data.jobs ?? []
  }
}

export const adultVideoBatchClient = new AdultVideoBatchClient()
