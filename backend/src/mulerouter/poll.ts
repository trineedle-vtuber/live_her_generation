import { MuleRouterError, mulerouterGetJson } from './client.js'

const POLL_MS = 1500
const TIMEOUT_MS = 600_000

type TaskEnvelope = {
  task_info?: {
    id?: string
    status?: string
    error?: { title?: string; detail?: string; code?: number }
  }
  images?: string[]
}

type VideoTaskEnvelope = {
  task_info?: TaskEnvelope['task_info']
  videos?: string[]
}

function extractCreateError(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const o = data as Record<string, unknown>
  if (typeof o.message === 'string') return o.message
  const ti = o.task_info as TaskEnvelope['task_info'] | undefined
  if (ti?.error && typeof ti.error === 'object' && ti.error !== null) {
    const e = ti.error as Record<string, unknown>
    if (typeof e.detail === 'string') return e.detail
    if (typeof e.title === 'string') return e.title
  }
  return undefined
}

/**
 * POST /generation may return 202 (doc) or 200 (actual). If the body already
 * contains completed `images`, skip polling.
 */
export async function resolveTaskAfterCreate(
  pollPath: string,
  httpStatus: number,
  data: unknown,
): Promise<{ imageUrls: string[]; taskId: string }> {
  if (httpStatus !== 200 && httpStatus !== 202) {
    const msg = extractCreateError(data) ?? `Unexpected HTTP ${httpStatus}`
    throw new MuleRouterError(msg, httpStatus)
  }

  const d = data as TaskEnvelope
  const taskId = d.task_info?.id
  if (!taskId) {
    throw new MuleRouterError('No task id in create response', 500)
  }

  const st = d.task_info?.status
  if (st === 'failed') {
    const err = d.task_info?.error
    const msg = err?.detail ?? err?.title ?? 'Task failed'
    throw new MuleRouterError(msg, 500, String(err?.code))
  }

  if (
    (st === 'completed' || st === 'succeeded') &&
    Array.isArray(d.images) &&
    d.images.length > 0
  ) {
    return { imageUrls: d.images, taskId }
  }

  const imageUrls = await pollGenerationTask(pollPath, taskId)
  return { imageUrls, taskId }
}

function isTerminalProcessing(status: string | undefined): boolean {
  if (!status) return false
  return !['pending', 'queued', 'running', 'processing'].includes(status)
}

export async function pollGenerationTask(pollPath: string, taskId: string): Promise<string[]> {
  const path = `${pollPath}/${taskId}`
  const start = Date.now()

  while (Date.now() - start < TIMEOUT_MS) {
    const { status, data } = await mulerouterGetJson(path)
    if (status !== 200) {
      const msg =
        typeof data === 'object' && data !== null && 'message' in data
          ? String((data as { message?: string }).message)
          : `HTTP ${status}`
      throw new MuleRouterError(msg, status)
    }

    const d = data as TaskEnvelope
    const st = d.task_info?.status

    if (st === 'failed') {
      const err = d.task_info?.error
      const msg = err?.detail ?? err?.title ?? 'Task failed'
      throw new MuleRouterError(msg, 500, String(err?.code))
    }

    if (st === 'completed' || st === 'succeeded') {
      const imgs = d.images
      if (Array.isArray(imgs) && imgs.length > 0) {
        return imgs
      }
      throw new MuleRouterError('Task completed but no images in response', 500)
    }

    if (isTerminalProcessing(st)) {
      throw new MuleRouterError(`Unexpected task status: ${st ?? 'unknown'}`, 500)
    }

    await new Promise((r) => setTimeout(r, POLL_MS))
  }

  throw new MuleRouterError('Polling timed out waiting for task result', 504)
}

/**
 * Same as image flow but result key is `videos` (Wan I2V, etc.).
 */
export async function resolveVideoTaskAfterCreate(
  pollPath: string,
  httpStatus: number,
  data: unknown,
): Promise<{ videoUrls: string[]; taskId: string }> {
  if (httpStatus !== 200 && httpStatus !== 202) {
    const msg = extractCreateError(data) ?? `Unexpected HTTP ${httpStatus}`
    throw new MuleRouterError(msg, httpStatus)
  }

  const d = data as VideoTaskEnvelope
  const taskId = d.task_info?.id
  if (!taskId) {
    throw new MuleRouterError('No task id in create response', 500)
  }

  const st = d.task_info?.status
  if (st === 'failed') {
    const err = d.task_info?.error
    const msg = err?.detail ?? err?.title ?? 'Task failed'
    throw new MuleRouterError(msg, 500, String(err?.code))
  }

  if (
    (st === 'completed' || st === 'succeeded') &&
    Array.isArray(d.videos) &&
    d.videos.length > 0
  ) {
    return { videoUrls: d.videos, taskId }
  }

  const videoUrls = await pollVideoTask(pollPath, taskId)
  return { videoUrls, taskId }
}

export async function pollVideoTask(pollPath: string, taskId: string): Promise<string[]> {
  const path = `${pollPath}/${taskId}`
  const start = Date.now()

  while (Date.now() - start < TIMEOUT_MS) {
    const { status, data } = await mulerouterGetJson(path)
    if (status !== 200) {
      const msg =
        typeof data === 'object' && data !== null && 'message' in data
          ? String((data as { message?: string }).message)
          : `HTTP ${status}`
      throw new MuleRouterError(msg, status)
    }

    const d = data as VideoTaskEnvelope
    const st = d.task_info?.status

    if (st === 'failed') {
      const err = d.task_info?.error
      const msg = err?.detail ?? err?.title ?? 'Task failed'
      throw new MuleRouterError(msg, 500, String(err?.code))
    }

    if (st === 'completed' || st === 'succeeded') {
      const vids = d.videos
      if (Array.isArray(vids) && vids.length > 0) {
        return vids
      }
      throw new MuleRouterError('Task completed but no videos in response', 500)
    }

    if (isTerminalProcessing(st)) {
      throw new MuleRouterError(`Unexpected task status: ${st ?? 'unknown'}`, 500)
    }

    await new Promise((r) => setTimeout(r, POLL_MS))
  }

  throw new MuleRouterError('Polling timed out waiting for video result', 504)
}
