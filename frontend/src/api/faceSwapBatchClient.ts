/**
 * 폴더 자동 Face-Swap 배치 — `/api/liveher/face-swap-batch/*` 호출 래퍼.
 */

export type FaceSwapBatchStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'stopped'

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
  status: FaceSwapBatchStatus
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

export interface FaceSwapBatchStartParams {
  inputDir: string
  outputDir: string
  /** 스팟 `로라 제작용 이미지셋` 절대 경로 — 하위 `front` / `side` / `back`. */
  loraDatasetDir: string
  soft: boolean
  chunkSize?: number
  seedsPerImage?: number
  /** 비우면 서버 기본 본문 프롬프트. */
  seedreamPrompt?: string
  seedreamPromptPrefix?: string
  seedreamPromptSuffix?: string
  /** 생략 시 서버 기본 `3040x5504`. */
  seedreamSize?: string
  /** 생략 시 서버 기본 `false`. */
  seedreamWatermark?: boolean
  /** face-mask 결과 PNG 를 `<outputDir>/_mask/` 에도 따로 저장. 기본 true. */
  saveMaskedImages?: boolean
}

const ROOT = '/api/liveher/face-swap-batch'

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

class FaceSwapBatchClient {
  async start(params: FaceSwapBatchStartParams): Promise<FaceSwapBatchJob> {
    const res = await fetch(`${ROOT}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    })
    const data = await readJson<{ success: boolean; job: FaceSwapBatchJob }>(res)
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

  async getStatus(jobId: string): Promise<FaceSwapBatchJob> {
    const res = await fetch(`${ROOT}/${encodeURIComponent(jobId)}/status`)
    const data = await readJson<{ success: boolean; job: FaceSwapBatchJob }>(res)
    return data.job
  }

  async getJobs(): Promise<FaceSwapBatchJob[]> {
    const res = await fetch(`${ROOT}/jobs`)
    const data = await readJson<{ success: boolean; jobs: FaceSwapBatchJob[] }>(res)
    return data.jobs ?? []
  }
}

export const faceSwapBatchClient = new FaceSwapBatchClient()
