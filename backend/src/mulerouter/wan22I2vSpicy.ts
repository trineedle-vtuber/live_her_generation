import { PROMPT_EXTEND, WAN22_I2V_SPICY_PATH } from './constants.js'
import { mulerouterPostJson } from './client.js'
import { resolveVideoTaskAfterCreate } from './poll.js'
import { resolveSeedOptional } from './seed.js'

export type Wan22I2vParams = {
  image: string
  /** Optional end keyframe (URL or data URL). Upstream may expose this ahead of published OpenAPI. */
  lastFrame?: string | null
  prompt: string
  duration: 5 | 8
  resolution: '480p' | '720p'
  seed?: number | null
}

export interface VideoGenerationResult {
  videoUrls: string[]
  requestId?: string
  seed: number
}

export async function generateWan22I2vSpicy(
  params: Wan22I2vParams,
): Promise<VideoGenerationResult> {
  const resolvedSeed = resolveSeedOptional(params.seed ?? undefined)

  const body: Record<string, unknown> = {
    image: params.image,
    prompt: params.prompt,
    duration: params.duration,
    resolution: params.resolution,
    prompt_extend: PROMPT_EXTEND,
    seed: resolvedSeed,
  }

  const last = params.lastFrame?.trim()
  if (last) {
    body.last_frame = last
  }

  const { status, data } = await mulerouterPostJson(WAN22_I2V_SPICY_PATH, body)
  const { videoUrls, taskId } = await resolveVideoTaskAfterCreate(
    WAN22_I2V_SPICY_PATH,
    status,
    data,
  )

  return {
    videoUrls,
    requestId: taskId,
    seed: resolvedSeed,
  }
}
