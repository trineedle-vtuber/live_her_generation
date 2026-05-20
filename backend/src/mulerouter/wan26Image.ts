import { PROMPT_EXTEND, WAN26_IMAGE_PATH } from './constants.js'
import { mulerouterPostJson } from './client.js'
import { resolveTaskAfterCreate } from './poll.js'
import type { GenerationResult } from './zImageSpicy.js'
import { resolveSeedOptional } from './seed.js'

const MAX_IMAGES = 3

export type Wan26ImageParams = {
  prompt: string
  /** 1–3 URLs or data URLs */
  images: string[]
  negativePrompt?: string | null
  size?: string | null
  /** 1–4 (API default 4; we default 1 in routes to reduce cost unless set). */
  n?: number
  seed?: number | null
  /**
   * Upstream `safety_filter`. 기본은 끔(`false`). `true`로만 명시하면 켜짐.
   */
  safetyFilter?: boolean | null
}

function clampN(n: number): number {
  return Math.min(4, Math.max(1, Math.floor(n)))
}

export async function generateWan26Image(
  params: Wan26ImageParams,
): Promise<GenerationResult> {
  const imgs = params.images.map((s) => s.trim()).filter(Boolean)
  if (imgs.length < 1 || imgs.length > MAX_IMAGES) {
    throw new Error(`Wan2.6-image requires 1–${MAX_IMAGES} images, got ${imgs.length}`)
  }

  const resolvedSeed = resolveSeedOptional(params.seed ?? undefined)
  const n = clampN(params.n ?? 1)

  const body: Record<string, unknown> = {
    prompt: params.prompt,
    images: imgs,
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

  // MuleRouter/Alibaba: 기본은 콘텐츠 안전 검사 끔. true 로만 켬.
  body.safety_filter = params.safetyFilter === true

  const { status, data } = await mulerouterPostJson(WAN26_IMAGE_PATH, body)
  const { imageUrls, taskId } = await resolveTaskAfterCreate(WAN26_IMAGE_PATH, status, data)

  return {
    imageUrls,
    requestId: taskId,
    seed: resolvedSeed,
  }
}
