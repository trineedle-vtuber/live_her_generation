/**
 * 성인 레퍼런스 자동화 — `/api/liveher/adult-ref-batch/*` 호출 래퍼.
 * 백엔드 [`adultRefBatch`](../../../backend/src/liveher/adultRefBatch.ts) 의 폴링 진행률 기반 잡 제어.
 */

export type AdultRefBatchStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'stopped'

export type AdultRefSeedMode = 'random' | 'fixed'

export interface AdultRefBatchJob {
  id: string
  characterPrefix: string
  commonSuffix: string
  poses: string[]
  seedsPerPose: number
  size: string
  outputDir: string
  seedMode: AdultRefSeedMode
  status: AdultRefBatchStatus
  currentPoseIndex: number
  totalPoses: number
  currentSeedIndex: number
  totalImages: number
  createdAt: string
  completedAt?: string
  error?: string
  logs: string[]
}

export interface AdultRefStartParams {
  characterPrefix: string
  commonSuffix: string
  poses: string[]
  seedsPerPose: number
  size: string
  outputDir: string
  seedMode: AdultRefSeedMode
}

const ROOT = '/api/liveher/adult-ref-batch'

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

class AdultRefBatchClient {
  async start(params: AdultRefStartParams): Promise<{ job: AdultRefBatchJob; warning?: string }> {
    const res = await fetch(`${ROOT}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    })
    const data = await readJson<{ success: boolean; job: AdultRefBatchJob; warning?: string }>(res)
    return { job: data.job, ...(data.warning ? { warning: data.warning } : {}) }
  }

  async pause(jobId: string): Promise<void> {
    const res = await fetch(`${ROOT}/${encodeURIComponent(jobId)}/pause`, { method: 'POST' })
    await readJson<{ success: boolean }>(res)
  }

  async resume(jobId: string): Promise<void> {
    const res = await fetch(`${ROOT}/${encodeURIComponent(jobId)}/resume`, { method: 'POST' })
    await readJson<{ success: boolean }>(res)
  }

  async stop(jobId: string): Promise<void> {
    const res = await fetch(`${ROOT}/${encodeURIComponent(jobId)}/stop`, { method: 'POST' })
    await readJson<{ success: boolean }>(res)
  }

  async getStatus(jobId: string): Promise<AdultRefBatchJob> {
    const res = await fetch(`${ROOT}/${encodeURIComponent(jobId)}/status`)
    const data = await readJson<{ success: boolean; job: AdultRefBatchJob }>(res)
    return data.job
  }

  async getJobs(): Promise<AdultRefBatchJob[]> {
    const res = await fetch(`${ROOT}/jobs`)
    const data = await readJson<{ success: boolean; jobs: AdultRefBatchJob[] }>(res)
    return data.jobs ?? []
  }
}

export const adultRefBatchClient = new AdultRefBatchClient()
