import axios from 'axios'

/** 공식 가이드·SDK 예시와 동일 */
const MODEL = 'gpt-image-2'

function resolveImageTimeout(timeoutMs?: number): number {
  if (typeof timeoutMs === 'number' && timeoutMs >= 60_000) {
    return Math.min(timeoutMs, 3_600_000)
  }
  return 900_000
}

export type GptImage2OutputEntry = {
  b64_json: string
  revised_prompt?: string
}

type OpenAiImageResponse = {
  created?: number
  data?: Array<{
    b64_json?: string
    url?: string
    revised_prompt?: string
  }>
  error?: { message?: string; type?: string; code?: string; param?: unknown }
}

function normalizeBase(base: string): string {
  return base.replace(/\/$/, '')
}

function mapData(resp: OpenAiImageResponse): GptImage2OutputEntry[] {
  const rows = resp.data ?? []
  const out: GptImage2OutputEntry[] = []
  for (const row of rows) {
    let b64 = row.b64_json
    if (!b64 && row.url?.startsWith('data:')) {
      const comma = row.url.indexOf(',')
      if (comma > 0) b64 = row.url.slice(comma + 1)
    }
    if (b64) {
      out.push({
        b64_json: b64,
        ...(row.revised_prompt ? { revised_prompt: row.revised_prompt } : {}),
      })
    }
  }
  return out
}

function clampN(n: number): number {
  return Math.min(Math.max(n, 1), 10)
}

/** OpenAI Image API 에러 본문을 그대로 전달하기 위한 헬프 */
export class OpenAiImagesRequestError extends Error {
  readonly status: number
  readonly payload: unknown

  constructor(status: number, payload: unknown) {
    super(
      typeof payload === 'object' && payload !== null && 'error' in payload
        ? JSON.stringify(payload)
        : String(payload),
    )
    this.name = 'OpenAiImagesRequestError'
    this.status = status
    this.payload = payload
  }
}

/**
 * 텍스트 전용 생성 — `POST /v1/images/generations`
 * GPT Image 모델은 기본이 base64 이며 `response_format` 은 지원하지 않음(문서).
 */
export async function generateGptImage2(params: {
  apiKey: string
  baseUrl: string
  prompt: string
  n?: number
  size?: string
  quality?: string
  outputFormat?: 'png' | 'jpeg' | 'webp'
  moderation?: 'auto' | 'low'
  /** axios timeout (ms). 생략 시 15분 */
  timeoutMs?: number
}): Promise<{ images: GptImage2OutputEntry[]; raw: OpenAiImageResponse }> {
  const root = normalizeBase(params.baseUrl)
  const url = `${root}/v1/images/generations`
  const body: Record<string, unknown> = {
    model: MODEL,
    prompt: params.prompt,
    n: clampN(params.n ?? 1),
  }
  if (params.size) body.size = params.size
  if (params.quality) body.quality = params.quality
  if (params.outputFormat) body.output_format = params.outputFormat
  if (params.moderation) body.moderation = params.moderation

  const res = await axios.post<OpenAiImageResponse>(url, body, {
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
    },
    timeout: resolveImageTimeout(params.timeoutMs),
    validateStatus: () => true,
  })

  if (res.status < 200 || res.status >= 300) {
    throw new OpenAiImagesRequestError(res.status, res.data)
  }

  const images = mapData(res.data as OpenAiImageResponse)
  if (images.length === 0) {
    throw new OpenAiImagesRequestError(
      res.status,
      res.data ?? { error: 'no image data (b64_json) in response' },
    )
  }
  return { images, raw: res.data }
}

/**
 * 참조 이미지 편집·합성 — `POST /v1/images/edits`
 * 최신 가이드: JSON 본문 `images: [{ image_url: data URL 또는 https }]`, `model: gpt-image-2`.
 * 멀티파트 `image[]` 는 일부 게이트웨이에서 레거시 `dall-e-2` 전용으로만 검증되는 경우가 있어 사용하지 않음.
 */
export async function editGptImage2(params: {
  apiKey: string
  baseUrl: string
  prompt: string
  imageParts: Array<{ buffer: Buffer; mime: string }>
  n?: number
  size?: string
  quality?: string
  outputFormat?: 'png' | 'jpeg' | 'webp'
  moderation?: 'auto' | 'low'
  /** axios timeout (ms). 생략 시 15분 */
  timeoutMs?: number
}): Promise<{ images: GptImage2OutputEntry[]; raw: OpenAiImageResponse }> {
  const root = normalizeBase(params.baseUrl)
  const url = `${root}/v1/images/edits`

  const imagesPayload = params.imageParts.map((p) => {
    const mime = (p.mime || 'image/png').split(';')[0].trim()
    const b64 = p.buffer.toString('base64')
    return { image_url: `data:${mime};base64,${b64}` }
  })

  const body: Record<string, unknown> = {
    model: MODEL,
    prompt: params.prompt,
    n: clampN(params.n ?? 1),
    images: imagesPayload,
  }
  if (params.size) body.size = params.size
  if (params.quality) body.quality = params.quality
  if (params.outputFormat) body.output_format = params.outputFormat
  if (params.moderation) body.moderation = params.moderation

  const res = await axios.post<OpenAiImageResponse>(url, body, {
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
    },
    timeout: resolveImageTimeout(params.timeoutMs),
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    validateStatus: () => true,
  })

  if (res.status < 200 || res.status >= 300) {
    throw new OpenAiImagesRequestError(res.status, res.data)
  }

  const images = mapData(res.data as OpenAiImageResponse)
  if (images.length === 0) {
    throw new OpenAiImagesRequestError(
      res.status,
      res.data ?? { error: 'no image data (b64_json) in response' },
    )
  }
  return { images, raw: res.data }
}
