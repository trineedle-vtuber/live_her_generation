import axios from 'axios'
import { getArkApiKey, getBytePlusApiBase, getSeedanceApiModel } from '../config.js'

/**
 * BytePlus Seedance 2.0 Fast — 단일 I2V (first frame, 선택적으로 last frame).
 * POST /api/v3/contents/generations/tasks 후 GET 폴링.
 * https://ai.byteplus.com/ark/region:ap-southeast-1/docs/ModelArk/Video_Generation_API
 */

const POLL_MS = 5000
const MAX_POLL_ATTEMPTS = 180
const MAX_CONSECUTIVE_ERRORS = 5

/** Seedance 2.0 fast 720p · 9:16 = 720×1280 */
export const SEEDANCE_FAST_RESOLUTION = '720p' as const
export const SEEDANCE_FAST_RATIO = '9:16' as const

export type SeedanceRatio = '9:16' | '4:3'

export function parseSeedanceRatio(raw: unknown): SeedanceRatio {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
  return s === '4:3' ? '4:3' : '9:16'
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

function requireArkKey(): string {
  const key = getArkApiKey()
  if (!key) {
    throw new Error('Missing ARK_API_KEY in environment.')
  }
  return key
}

function clampDuration(raw: number): number {
  if (!Number.isFinite(raw)) return 5
  return Math.max(4, Math.min(15, Math.floor(raw)))
}

function extractErrorMessage(data: unknown, fallback: string): string {
  if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>
    if (typeof o.message === 'string' && o.message.trim()) return o.message
    const err = o.error
    if (typeof err === 'string' && err.trim()) return err
    if (err && typeof err === 'object') {
      const e = err as Record<string, unknown>
      const code = typeof e.code === 'string' ? e.code.trim() : ''
      const msg = typeof e.message === 'string' ? e.message.trim() : ''
      if (code && msg) return `${code}: ${msg}`
      if (msg) return msg
      if (code) return code
    }
    if (typeof o.error_code === 'string' && o.error_code.trim()) {
      return o.error_code.trim()
    }
  }
  return fallback
}

function seedanceLog(msg: string, extra?: Record<string, unknown>): void {
  const parts = extra
    ? Object.entries(extra)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${k}=${v}`)
        .join(' ')
    : ''
  console.log(parts ? `[seedance] ${msg} ${parts}` : `[seedance] ${msg}`)
}

function taskStatusOf(data: Record<string, unknown>): string {
  const raw = data.status ?? data.task_status ?? data.state
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return s || 'unknown'
}

function isSuccessStatus(status: string): boolean {
  return status === 'succeeded' || status === 'success' || status === 'completed'
}

function isTerminalFailure(status: string): boolean {
  return (
    status === 'failed' ||
    status === 'fail' ||
    status === 'expired' ||
    status === 'cancelled' ||
    status === 'canceled' ||
    status === 'error'
  )
}

function elapsedLabel(startedAt: number): string {
  return `${Math.round((Date.now() - startedAt) / 1000)}s`
}

const MAX_REFERENCE_IMAGES = 9

export async function generateSeedanceFastI2v(params: {
  /** first_frame. 레퍼런스 이미지를 넘기면 사용하지 않습니다. */
  imageDataUri?: string
  prompt: string
  duration: number
  /** true면 last_frame 을 넣음. false면 first_frame만. 기본 true. */
  useLastFrame?: boolean
  /** last_frame URL/data URI. 없으면 first frame 이미지를 그대로 사용. */
  lastFrameDataUri?: string
  /**
   * 첨부 순서 = 프롬프트의 Image 1, Image 2, … (최대 9).
   * 하나라도 있으면 first/last frame 대신 `reference_image` 로 보냅니다.
   */
  referenceImageDataUris?: string[]
  /** 있으면 본문 텍스트에 이어 붙임 (Seedance는 별도 negative_prompt 필드가 없음). */
  negativePrompt?: string
  /** BytePlus `ratio`. 기본 `9:16`. */
  ratio?: SeedanceRatio
  /** true면 `generate_audio`. 미지정 시 무음. Seedance Fast 탭은 요청에서 true를 기본으로 보냅니다. */
  generateAudio?: boolean
}): Promise<{ videoUrl: string; taskId: string }> {
  const apiBase = getBytePlusApiBase()
  const apiKey = requireArkKey()
  const model = getSeedanceApiModel()
  const duration = clampDuration(params.duration)
  const useLastFrame = params.useLastFrame !== false
  const ratio = params.ratio === '4:3' ? '4:3' : SEEDANCE_FAST_RATIO
  const generateAudio = params.generateAudio === true
  const negative = params.negativePrompt?.trim()
  const text = negative ? `${params.prompt}\n\n${negative}` : params.prompt
  const referenceImages = (params.referenceImageDataUris ?? [])
    .map((url) => url.trim())
    .filter(Boolean)

  const content: Array<Record<string, unknown>> = [{ type: 'text', text }]
  if (referenceImages.length > 0) {
    if (referenceImages.length > MAX_REFERENCE_IMAGES) {
      throw new Error(
        `Seedance reference images are limited to ${MAX_REFERENCE_IMAGES}.`,
      )
    }
    for (const url of referenceImages) {
      content.push({
        type: 'image_url',
        image_url: { url },
        role: 'reference_image',
      })
    }
  } else {
    const firstUrl = params.imageDataUri?.trim()
    if (!firstUrl) {
      throw new Error('Seedance first frame image is required.')
    }
    content.push({
      type: 'image_url',
      image_url: { url: firstUrl },
      role: 'first_frame',
    })
    if (useLastFrame) {
      const lastUrl = params.lastFrameDataUri?.trim() || firstUrl
      content.push({
        type: 'image_url',
        image_url: { url: lastUrl },
        role: 'last_frame',
      })
    }
  }

  const body = {
    model,
    content,
    resolution: SEEDANCE_FAST_RESOLUTION,
    ratio,
    duration,
    generate_audio: generateAudio,
    watermark: false,
  }

  const startedAt = Date.now()
  seedanceLog('create', {
    model,
    duration,
    ratio,
    imageMode: referenceImages.length > 0 ? 'reference' : 'frames',
    images: referenceImages.length > 0 ? referenceImages.length : useLastFrame ? 2 : 1,
    lastFrame: referenceImages.length > 0 ? 0 : useLastFrame ? 1 : 0,
    audio: generateAudio ? 1 : 0,
    promptChars: text.length,
  })

  const createRes = await axios.post(
    `${apiBase}/api/v3/contents/generations/tasks`,
    body,
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      timeout: 120_000,
      validateStatus: () => true,
    },
  )

  if (createRes.status < 200 || createRes.status >= 300) {
    const msg = extractErrorMessage(
      createRes.data,
      `Seedance create failed (HTTP ${createRes.status})`,
    )
    seedanceLog('create failed', {
      http: createRes.status,
      error: msg,
      elapsed: elapsedLabel(startedAt),
    })
    throw new Error(msg)
  }

  const taskId =
    (createRes.data?.id as string | undefined) ??
    (createRes.data?.task_id as string | undefined)
  if (!taskId) {
    seedanceLog('create failed', {
      error: 'no task id',
      keys:
        createRes.data && typeof createRes.data === 'object'
          ? Object.keys(createRes.data as object).slice(0, 8).join(',')
          : 'none',
    })
    throw new Error('Seedance create response had no task id')
  }

  seedanceLog('task created', { id: taskId, elapsed: elapsedLabel(startedAt) })

  let consecutiveErrors = 0
  let lastStatus = ''
  for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt++) {
    try {
      const statusRes = await axios.get(
        `${apiBase}/api/v3/contents/generations/tasks/${encodeURIComponent(taskId)}`,
        {
          headers: { Authorization: `Bearer ${apiKey}` },
          timeout: 30_000,
          validateStatus: () => true,
        },
      )
      if (statusRes.status !== 200) {
        consecutiveErrors += 1
        seedanceLog('health', {
          id: taskId,
          poll: `${attempt}/${MAX_POLL_ATTEMPTS}`,
          status: 'poll_http_error',
          http: statusRes.status,
          consecutiveErrors,
          elapsed: elapsedLabel(startedAt),
          error: extractErrorMessage(statusRes.data, ''),
        })
        if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
          throw new Error(
            extractErrorMessage(
              statusRes.data,
              `Seedance poll failed (HTTP ${statusRes.status})`,
            ),
          )
        }
        await sleep(statusRes.status === 429 ? POLL_MS * 2 : POLL_MS)
        continue
      }

      consecutiveErrors = 0
      const data = statusRes.data as Record<string, unknown>
      const status = taskStatusOf(data)
      const error = extractErrorMessage(data, '')
      lastStatus = status
      seedanceLog('health', {
        id: taskId,
        poll: `${attempt}/${MAX_POLL_ATTEMPTS}`,
        status,
        elapsed: elapsedLabel(startedAt),
        ...(status === 'unknown'
          ? { keys: Object.keys(data).slice(0, 8).join(',') || 'none' }
          : {}),
        ...(error ? { error } : {}),
      })

      if (isSuccessStatus(status)) {
        const content = data.content as Record<string, unknown> | undefined
        const videoUrl =
          typeof content?.video_url === 'string' ? content.video_url : ''
        if (!videoUrl) {
          seedanceLog('done', {
            id: taskId,
            status: 'succeeded_no_url',
            elapsed: elapsedLabel(startedAt),
          })
          throw new Error('Seedance succeeded but no video_url')
        }
        seedanceLog('done', {
          id: taskId,
          status: 'succeeded',
          elapsed: elapsedLabel(startedAt),
        })
        return { videoUrl, taskId }
      }
      if (isTerminalFailure(status)) {
        const msg = extractErrorMessage(data, `Seedance task ${status}`)
        seedanceLog('done', {
          id: taskId,
          status,
          elapsed: elapsedLabel(startedAt),
          error: msg,
        })
        throw new Error(
          msg.startsWith('Seedance') ? msg : `Seedance task ${status}: ${msg}`,
        )
      }
    } catch (e) {
      if (
        isTerminalFailure(lastStatus) ||
        (e instanceof Error &&
          (e.message.startsWith('Seedance') || e.message.includes('video_url')))
      ) {
        if (!isTerminalFailure(lastStatus)) {
          seedanceLog('done', {
            id: taskId,
            status: lastStatus || 'failed',
            elapsed: elapsedLabel(startedAt),
            error: e instanceof Error ? e.message : String(e),
          })
        }
        throw e
      }
      consecutiveErrors += 1
      seedanceLog('health', {
        id: taskId,
        poll: `${attempt}/${MAX_POLL_ATTEMPTS}`,
        status: 'poll_exception',
        consecutiveErrors,
        elapsed: elapsedLabel(startedAt),
        error: e instanceof Error ? e.message : String(e),
      })
      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        throw new Error(
          `Seedance poll error: ${e instanceof Error ? e.message : e}`,
        )
      }
    }
    await sleep(POLL_MS)
  }

  seedanceLog('done', {
    id: taskId,
    status: lastStatus || 'timeout',
    elapsed: elapsedLabel(startedAt),
    error: 'polling timed out',
  })
  throw new Error('Seedance polling timed out waiting for video result')
}
