import { PROMPT_EXTEND, WAN27_I2V_SPICY_PATH } from './constants.js'
import { mulerouterPostJson } from './client.js'
import { resolveVideoTaskAfterCreate } from './poll.js'
import { resolveSeedOptional } from './seed.js'
import type { VideoGenerationResult } from './wan22I2vSpicy.js'

export type Wan27I2vParams = {
  image: string
  prompt: string
  duration: number
  resolution: '720p' | '1080p'
  seed?: number | null
  negativePrompt?: string
}

export async function generateWan27I2vSpicy(
  params: Wan27I2vParams,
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

  const neg = params.negativePrompt?.trim()
  if (neg) {
    body.negative_prompt = neg
  }

  const { status, data } = await mulerouterPostJson(WAN27_I2V_SPICY_PATH, body)
  const { videoUrls, taskId } = await resolveVideoTaskAfterCreate(
    WAN27_I2V_SPICY_PATH,
    status,
    data,
  )

  return {
    videoUrls,
    requestId: taskId,
    seed: resolvedSeed,
  }
}
