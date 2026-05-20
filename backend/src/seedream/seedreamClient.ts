import axios from 'axios'

const POLL_MS = 4000
const MAX_POLLS = 180

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r))
}

/** Extract image URLs from BytePlus / ModelArk–style task result payloads. */
function extractImageUrls(content: unknown): string[] {
  if (!content || typeof content !== 'object') return []
  const c = content as Record<string, unknown>
  const urls: string[] = []
  const maybePush = (u: unknown) => {
    if (typeof u === 'string' && u.startsWith('http')) urls.push(u)
  }
  maybePush(c.url)
  maybePush(c.image_url)
  const images = c.images ?? c.image_urls ?? c.data
  if (Array.isArray(images)) {
    for (const item of images) {
      if (typeof item === 'string') maybePush(item)
      else if (item && typeof item === 'object') {
        const o = item as Record<string, unknown>
        maybePush(o.url)
        maybePush(o.image_url)
      }
    }
  }
  const nested = c.image as Record<string, unknown> | undefined
  if (nested?.url) maybePush(nested.url)
  return [...new Set(urls)]
}

/** OpenAI 호환 `POST .../images/generations` 응답: `{ data: [ { url | b64_json } ] }` */
function extractOpenAiGenerationUrls(payload: unknown): string[] {
  const root = payload as Record<string, unknown>
  const data = root?.data
  if (!Array.isArray(data)) return []
  const out: string[] = []
  for (const row of data) {
    if (!row || typeof row !== 'object') continue
    const o = row as Record<string, unknown>
    const u = o.url
    if (typeof u === 'string' && u.startsWith('http')) out.push(u)
    const b64 = o.b64_json
    if (typeof b64 === 'string' && b64.length > 0) {
      out.push(`data:image/png;base64,${b64}`)
    }
  }
  return [...new Set(out)]
}

/**
 * 동기식 Image Generation — BytePlus [Image generation API](https://docs.byteplus.com/en/docs/ModelArk/1541523).
 * 엔드포인트(ep-…)가 내부적으로 `seedream-4-5` 같은 SKU 로 매핑돼 있어도,
 * `/contents/generations/tasks` 는 지원하지 않는 경우가 많아 이 경로를 최우선으로 시도한다.
 */
async function postImagesGenerationsSync(params: {
  apiBase: string
  apiKey: string
  model: string
  referenceImageUrl: string
  prompt: string
  size?: string
}): Promise<string[] | null> {
  const { apiBase, apiKey, model, referenceImageUrl, prompt, size } = params

  const bodies: Record<string, unknown>[] = [
    {
      model,
      prompt,
      image: referenceImageUrl,
      n: 1,
      response_format: 'url',
      ...(size ? { size } : {}),
    },
    {
      model,
      prompt,
      image: [referenceImageUrl],
      n: 1,
      response_format: 'url',
      ...(size ? { size } : {}),
    },
    {
      model,
      prompt,
      image: referenceImageUrl,
      ...(size ? { size } : {}),
    },
  ]

  for (const body of bodies) {
    try {
      const res = await axios.post(`${apiBase}/api/v3/images/generations`, body, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 120_000,
        validateStatus: () => true,
      })
      if (res.status >= 200 && res.status < 300) {
        const fromOpenAi = extractOpenAiGenerationUrls(res.data)
        if (fromOpenAi.length > 0) return fromOpenAi
        const fromGeneric = extractImageUrls(res.data)
        if (fromGeneric.length > 0) return fromGeneric
      }
    } catch {
      /* try next body variant */
    }
  }
  return null
}

export async function createSeedreamImageTask(params: {
  apiBase: string
  apiKey: string
  /** Ark 요청 본문 `model`: 파운데이션 Model ID 또는 추론 엔드포인트 ID(`ep-…`). */
  model: string
  referenceImageUrl: string
  prompt: string
  size?: string
}): Promise<{ taskId: string }> {
  const { apiBase, apiKey, model, referenceImageUrl, prompt, size } = params

  const bodyVariants = [
    {
      model,
      content: [
        { type: 'image_url', image_url: { url: referenceImageUrl } },
        { type: 'text', text: prompt },
      ],
      ...(size ? { size } : {}),
    },
    {
      model,
      prompt,
      image: referenceImageUrl,
      ...(size ? { size } : {}),
    },
    {
      model,
      prompt,
      image: [referenceImageUrl],
      ...(size ? { size } : {}),
    },
  ]

  let lastErr: string | undefined
  for (const body of bodyVariants) {
    try {
      const res = await axios.post(
        `${apiBase}/api/v3/images/generations/tasks`,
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
      if (res.status >= 200 && res.status < 300) {
        const id =
          (res.data?.id as string) ??
          (res.data?.task_id as string) ??
          (res.data?.task?.id as string)
        if (id) return { taskId: id }
      }
      lastErr =
        typeof res.data?.error?.message === 'string'
          ? res.data.error.message
          : JSON.stringify(res.data)?.slice(0, 500)
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e)
    }
  }

  throw new Error(
    `SeeDream task create failed: ${lastErr ?? 'unknown'} — 동기식 POST /api/v3/images/generations 도 실패했다면, 콘솔에서 엔드포인트가 SeeDream 이미지 생성 모델(전체 Model ID, 예: seedream-4-5-251128)에 연결돼 있는지 확인하세요.`,
  )
}

export async function pollSeedreamTask(params: {
  apiBase: string
  apiKey: string
  taskId: string
}): Promise<{ imageUrls: string[] }> {
  const { apiBase, apiKey, taskId } = params

  const pollUrl = `${apiBase}/api/v3/images/generations/tasks/${encodeURIComponent(taskId)}`

  for (let attempt = 1; attempt <= MAX_POLLS; attempt++) {
    try {
      const res = await axios.get(pollUrl, {
        headers: { Authorization: `Bearer ${apiKey}` },
        timeout: 60_000,
        validateStatus: () => true,
      })
      if (res.status === 200) {
        const data = res.data as Record<string, unknown>
        const status = String(data.status ?? '')
        if (status === 'failed') {
          throw new Error(String(data.error ?? 'SeeDream task failed'))
        }
        if (status === 'succeeded' || data.content) {
          const urls = extractImageUrls(data.content ?? data)
          if (urls.length > 0) return { imageUrls: urls }
        }
      }
    } catch (e) {
      if (e instanceof Error && e.message.includes('SeeDream task failed')) throw e
    }
    await sleep(POLL_MS)
  }

  throw new Error('SeeDream task polling timeout')
}

export async function generateSeedreamImage(params: {
  apiBase: string
  apiKey: string
  model: string
  referenceImageUrl: string
  prompt: string
  size?: string
}): Promise<{ imageUrls: string[]; taskId: string }> {
  const syncUrls = await postImagesGenerationsSync(params)
  if (syncUrls && syncUrls.length > 0) {
    return { imageUrls: syncUrls, taskId: `sync-${Date.now()}` }
  }

  const { taskId } = await createSeedreamImageTask(params)
  const { imageUrls } = await pollSeedreamTask({
    apiBase: params.apiBase,
    apiKey: params.apiKey,
    taskId,
  })
  return { imageUrls, taskId }
}

/** SeeDream 4.5 등 — 4K 세로(9:16) 픽셀 `size` (Face Swap 기본과 동일). */
export const SEEDREAM_45_SIZE_4K_9_16 = '3040x5504'

async function postImagesGenerationsSyncMultiRef(params: {
  apiBase: string
  apiKey: string
  model: string
  referenceImageUrls: string[]
  prompt: string
  size?: string
  watermark?: boolean
  /** 한 번에 생성할 이미지 수 (상한 6). */
  n?: number
}): Promise<string[] | null> {
  const {
    apiBase,
    apiKey,
    model,
    referenceImageUrls: urls,
    prompt,
    size,
    watermark,
    n: nRaw,
  } = params
  if (urls.length < 1 || urls.length > 3) return null

  const n = Math.max(1, Math.min(6, Math.floor(Number(nRaw) || 1)))

  const opt = {
    ...(size ? { size } : {}),
    ...(watermark !== undefined ? { watermark } : {}),
    n,
  }

  const imagePayload = urls.length === 1 ? urls[0] : urls
  const bodies: Record<string, unknown>[] = [
    {
      model,
      prompt,
      image: imagePayload,
      response_format: 'url',
      ...opt,
    },
    {
      model,
      prompt,
      image: urls,
      ...opt,
    },
  ]

  for (const body of bodies) {
    try {
      const res = await axios.post(`${apiBase}/api/v3/images/generations`, body, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 120_000,
        validateStatus: () => true,
      })
      if (res.status >= 200 && res.status < 300) {
        const fromOpenAi = extractOpenAiGenerationUrls(res.data)
        if (fromOpenAi.length > 0) return fromOpenAi
        const fromGeneric = extractImageUrls(res.data)
        if (fromGeneric.length > 0) return fromGeneric
      }
    } catch {
      /* next */
    }
  }
  return null
}

export async function createSeedreamMultiRefTask(params: {
  apiBase: string
  apiKey: string
  model: string
  referenceImageUrls: string[]
  prompt: string
  size?: string
  watermark?: boolean
  n?: number
}): Promise<{ taskId: string }> {
  const {
    apiBase,
    apiKey,
    model,
    referenceImageUrls: urls,
    prompt,
    size,
    watermark,
    n: nRaw,
  } = params
  if (urls.length < 1 || urls.length > 3) {
    throw new Error('referenceImageUrls must have 1–3 entries')
  }

  const n = Math.max(1, Math.min(6, Math.floor(Number(nRaw) || 1)))

  const opt = {
    ...(size ? { size } : {}),
    ...(watermark !== undefined ? { watermark } : {}),
    n,
  }

  const contentParts = urls.map((url) => ({
    type: 'image_url' as const,
    image_url: { url },
  }))

  const bodyVariants: Record<string, unknown>[] = [
    {
      model,
      content: [...contentParts, { type: 'text', text: prompt }],
      ...opt,
    },
    {
      model,
      prompt,
      image: urls.length === 1 ? urls[0] : urls,
      ...opt,
    },
  ]

  if (urls.length === 2) {
    bodyVariants.push({
      model,
      prompt,
      image: urls[0],
      image2: urls[1],
      ...opt,
    })
  }
  if (urls.length === 3) {
    bodyVariants.push({
      model,
      prompt,
      image: urls[0],
      image2: urls[1],
      image3: urls[2],
      ...opt,
    })
  }

  let lastErr: string | undefined
  for (const body of bodyVariants) {
    try {
      const res = await axios.post(
        `${apiBase}/api/v3/images/generations/tasks`,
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
      if (res.status >= 200 && res.status < 300) {
        const id =
          (res.data?.id as string) ??
          (res.data?.task_id as string) ??
          (res.data?.task?.id as string)
        if (id) return { taskId: id }
      }
      lastErr =
        typeof res.data?.error?.message === 'string'
          ? res.data.error.message
          : JSON.stringify(res.data)?.slice(0, 500)
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e)
    }
  }

  throw new Error(
    `SeeDream multi-ref task create failed: ${lastErr ?? 'unknown'}`,
  )
}

/**
 * SeeDream 4.5: 참조 이미지 1–3장(순서 유지) + 텍스트.
 * 동기 `/images/generations` 우선, 실패 시 async task.
 */
export async function generateSeedreamMultiRefImage(params: {
  apiBase: string
  apiKey: string
  model: string
  referenceImageUrls: string[]
  prompt: string
  size?: string
  watermark?: boolean
  /** 출력 장 수 (1–6). 미지정 시 1. */
  n?: number
}): Promise<{ imageUrls: string[]; taskId: string }> {
  const urls = params.referenceImageUrls
  if (urls.length < 1 || urls.length > 3) {
    throw new Error('referenceImageUrls must have 1–3 entries')
  }

  const syncUrls = await postImagesGenerationsSyncMultiRef({
    ...params,
    referenceImageUrls: urls,
    n: params.n,
  })
  if (syncUrls && syncUrls.length > 0) {
    return { imageUrls: syncUrls, taskId: `sync-${Date.now()}` }
  }

  const { taskId } = await createSeedreamMultiRefTask({
    ...params,
    referenceImageUrls: urls,
    n: params.n,
  })
  const { imageUrls } = await pollSeedreamTask({
    apiBase: params.apiBase,
    apiKey: params.apiKey,
    taskId,
  })
  return { imageUrls, taskId }
}

/**
 * SeeDream Face-Swap: 두 참조 이미지(1=인물, 2=마스크 RGBA) + 텍스트.
 * 동기 `/images/generations` 가 실패하면 async task 경로로 동일 본문 변형을 시도한다.
 */
async function postImagesGenerationsSyncDual(params: {
  apiBase: string
  apiKey: string
  model: string
  referenceImageUrlFirst: string
  referenceImageUrlSecond: string
  prompt: string
  size?: string
  watermark?: boolean
}): Promise<string[] | null> {
  const {
    apiBase,
    apiKey,
    model,
    referenceImageUrlFirst: u1,
    referenceImageUrlSecond: u2,
    prompt,
    size,
    watermark,
  } = params

  const opt = {
    ...(size ? { size } : {}),
    ...(watermark !== undefined ? { watermark } : {}),
  }

  const bodies: Record<string, unknown>[] = [
    {
      model,
      prompt,
      image: [u1, u2],
      n: 1,
      response_format: 'url',
      ...opt,
    },
    {
      model,
      prompt,
      image: [u1, u2],
      ...opt,
    },
  ]

  for (const body of bodies) {
    try {
      const res = await axios.post(`${apiBase}/api/v3/images/generations`, body, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 120_000,
        validateStatus: () => true,
      })
      if (res.status >= 200 && res.status < 300) {
        const fromOpenAi = extractOpenAiGenerationUrls(res.data)
        if (fromOpenAi.length > 0) return fromOpenAi
        const fromGeneric = extractImageUrls(res.data)
        if (fromGeneric.length > 0) return fromGeneric
      }
    } catch {
      /* next */
    }
  }
  return null
}

export async function createSeedreamFaceSwapTask(params: {
  apiBase: string
  apiKey: string
  model: string
  referenceImageUrlFirst: string
  referenceImageUrlSecond: string
  prompt: string
  size?: string
  watermark?: boolean
}): Promise<{ taskId: string }> {
  const {
    apiBase,
    apiKey,
    model,
    referenceImageUrlFirst: u1,
    referenceImageUrlSecond: u2,
    prompt,
    size,
    watermark,
  } = params

  const opt = {
    ...(size ? { size } : {}),
    ...(watermark !== undefined ? { watermark } : {}),
  }

  const bodyVariants = [
    {
      model,
      content: [
        { type: 'image_url', image_url: { url: u1 } },
        { type: 'image_url', image_url: { url: u2 } },
        { type: 'text', text: prompt },
      ],
      ...opt,
    },
    {
      model,
      prompt,
      image: [u1, u2],
      ...opt,
    },
    {
      model,
      prompt,
      image: u1,
      image2: u2,
      ...opt,
    },
  ]

  let lastErr: string | undefined
  for (const body of bodyVariants) {
    try {
      const res = await axios.post(
        `${apiBase}/api/v3/images/generations/tasks`,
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
      if (res.status >= 200 && res.status < 300) {
        const id =
          (res.data?.id as string) ??
          (res.data?.task_id as string) ??
          (res.data?.task?.id as string)
        if (id) return { taskId: id }
      }
      lastErr =
        typeof res.data?.error?.message === 'string'
          ? res.data.error.message
          : JSON.stringify(res.data)?.slice(0, 500)
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e)
    }
  }

  throw new Error(
    `SeeDream dual-ref task create failed: ${lastErr ?? 'unknown'}`,
  )
}

export async function generateSeedreamFaceSwapImage(params: {
  apiBase: string
  apiKey: string
  model: string
  referenceImageUrlFirst: string
  referenceImageUrlSecond: string
  prompt: string
  size?: string
  watermark?: boolean
}): Promise<{ imageUrls: string[]; taskId: string }> {
  const syncUrls = await postImagesGenerationsSyncDual(params)
  if (syncUrls && syncUrls.length > 0) {
    return { imageUrls: syncUrls, taskId: `sync-${Date.now()}` }
  }

  const { taskId } = await createSeedreamFaceSwapTask(params)
  const { imageUrls } = await pollSeedreamTask({
    apiBase: params.apiBase,
    apiKey: params.apiKey,
    taskId,
  })
  return { imageUrls, taskId }
}
