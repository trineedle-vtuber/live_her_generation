import { PROMPT_EXTEND, QWEN_IMAGE_EDIT_MAX_PATH } from './constants.js'
import { mulerouterPostJson } from './client.js'
import { resolveTaskAfterCreate } from './poll.js'
import type { GenerationResult } from './zImageSpicy.js'
import { resolveSeedOptional } from './seed.js'

export { SEED_MAX } from './seed.js'

const MAX_IMAGES = 3

export type QwenEditSpicyParams = {
  /** 1–3 image URLs or data URLs (order = Image 1 … Image 3 in prompts). */
  images: string[]
  prompt: string
  seed?: number | null
  negativePrompt?: string | null
  size?: string | null
  /** 1–6 */
  n?: number
  /** Omit or true → API default on; explicit false disables safety filter. */
  safetyFilter?: boolean | null
}

function clampN(n: number): number {
  return Math.min(6, Math.max(1, Math.floor(n)))
}

export async function editQwenImageSpicy(
  params: QwenEditSpicyParams,
): Promise<GenerationResult & { seed: number }> {
  const imgs = params.images.map((s) => s.trim()).filter(Boolean)
  if (imgs.length < 1 || imgs.length > MAX_IMAGES) {
    throw new Error(`Qwen image edit requires 1–${MAX_IMAGES} images, got ${imgs.length}`)
  }

  const resolvedSeed = resolveSeedOptional(params.seed ?? undefined)
  const n = clampN(params.n ?? 1)

  const body: Record<string, unknown> = {
    images: imgs,
    prompt: params.prompt,
    prompt_extend: PROMPT_EXTEND,
    seed: resolvedSeed,
    n,
  }

  if (params.negativePrompt !== undefined && params.negativePrompt !== null) {
    const np = String(params.negativePrompt).trim()
    if (np) body.negative_prompt = np
  }

  if (params.size !== undefined && params.size !== null && String(params.size).trim()) {
    body.size = String(params.size).trim()
  }

  if (params.safetyFilter === false) {
    body.safety_filter = false
  }

  const { status, data } = await mulerouterPostJson(QWEN_IMAGE_EDIT_MAX_PATH, body)
  const { imageUrls, taskId } = await resolveTaskAfterCreate(
    QWEN_IMAGE_EDIT_MAX_PATH,
    status,
    data,
  )

  return {
    imageUrls,
    requestId: taskId,
    seed: resolvedSeed,
  }
}
