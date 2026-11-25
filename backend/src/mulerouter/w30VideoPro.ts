import { PROMPT_EXTEND, W30_VIDEO_PRO_PATH } from './constants.js'
import { mulerouterPostJson } from './client.js'
import { resolveVideoTaskAfterCreate } from './poll.js'
import { resolveSeedOptional } from './seed.js'
import type { VideoGenerationResult } from './wan22I2vSpicy.js'

export type W30VideoProParams = {
  /** first frame: https URL, data URI, 또는 bare Base64 */
  image: string
  prompt: string
  duration: number
  /** UI 는 720p/1080p 만 넘김. w3.0-video-pro 는 1080p/2k/4k 만 지원 → 매핑. */
  resolution: string
  seed?: number | null
}

/** w3.0-video-pro 는 1080p/2k/4k 만 허용. 그 외(720p 등)는 1080p 로 보정. */
function resolveResolution(resolution: string): '1080p' | '2k' | '4k' {
  const r = resolution.trim().toLowerCase()
  if (r === '2k' || r === '4k' || r === '1080p') return r
  return '1080p'
}

export async function generateW30VideoProI2v(
  params: W30VideoProParams,
): Promise<VideoGenerationResult> {
  const resolvedSeed = resolveSeedOptional(params.seed ?? undefined)

  const body: Record<string, unknown> = {
    prompt: params.prompt,
    first_frame: params.image,
    resolution: resolveResolution(params.resolution),
    ratio: 'adaptive',
    duration: Math.round(params.duration),
    prompt_extend: PROMPT_EXTEND,
    seed: resolvedSeed,
  }

  const { status, data } = await mulerouterPostJson(W30_VIDEO_PRO_PATH, body)
  const { videoUrls, taskId } = await resolveVideoTaskAfterCreate(
    W30_VIDEO_PRO_PATH,
    status,
    data,
  )

  return {
    videoUrls,
    requestId: taskId,
    seed: resolvedSeed,
  }
}
