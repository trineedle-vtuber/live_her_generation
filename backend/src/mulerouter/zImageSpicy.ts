import { PROMPT_EXTEND, Z_IMAGE_SPICY_PATH } from './constants.js'
import { mulerouterPostJson } from './client.js'
import { resolveTaskAfterCreate } from './poll.js'
import { resolveSeedOptional } from './seed.js'

export type ZImageSpicyParams = {
  prompt: string
  width: number
  height: number
  seed?: number | null
}

export type GenerationResult = {
  imageUrls: string[]
  requestId?: string
  seed: number
}

export function clampDimension(n: number): number {
  return Math.min(1536, Math.max(256, Math.round(n)))
}

export function parseSizeToDimensions(sizeStr: string): { width: number; height: number } {
  const parts = sizeStr
    .trim()
    .split(/[*xX]/)
    .map((p) => parseInt(p.trim(), 10))
  if (parts.length === 2 && parts.every((x) => Number.isFinite(x))) {
    return {
      width: clampDimension(parts[0]),
      height: clampDimension(parts[1]),
    }
  }
  return { width: 1024, height: 1536 }
}

export async function generateZImageSpicy(params: ZImageSpicyParams): Promise<GenerationResult> {
  const { prompt, width, height, seed } = params
  const resolvedSeed = resolveSeedOptional(seed ?? undefined)

  const body: Record<string, unknown> = {
    prompt,
    width,
    height,
    prompt_extend: PROMPT_EXTEND,
    seed: resolvedSeed,
  }

  const { status, data } = await mulerouterPostJson(Z_IMAGE_SPICY_PATH, body)
  const { imageUrls, taskId } = await resolveTaskAfterCreate(Z_IMAGE_SPICY_PATH, status, data)
  return { imageUrls, requestId: taskId, seed: resolvedSeed }
}
