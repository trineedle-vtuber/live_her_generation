import axios from 'axios'

const DEFAULT_PROBE_TIMEOUT_MS = 10_000
const MAX_PROBE_TIMEOUT_MS = 30_000

export type OpenAiModelsProbe = {
  endpoint: string
  ok: boolean
  httpStatus?: number
  elapsedMs: number
  error?: string
  code?: string
  responseBody?: unknown
}

function normalizeBase(base: string): string {
  return base.replace(/\/$/, '')
}

/**
 * OpenAI API 키·네트워크만 빠르게 확인 (이미지 생성 자체는 호출하지 않음).
 * `GET /v1/models` 는 매우 작은 호출이라 일반 타임아웃과 구분 진단용으로 적합함.
 */
export async function probeOpenAiModels(params: {
  apiKey: string
  baseUrl: string
  timeoutMs?: number
}): Promise<OpenAiModelsProbe> {
  const root = normalizeBase(params.baseUrl)
  const url = `${root}/v1/models`
  const timeout = Math.min(
    Math.max(params.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS, 500),
    MAX_PROBE_TIMEOUT_MS,
  )
  const t0 = Date.now()
  try {
    const r = await axios.get(url, {
      headers: { Authorization: `Bearer ${params.apiKey}` },
      timeout,
      validateStatus: () => true,
      params: { limit: 1 },
    })
    const elapsedMs = Date.now() - t0
    const ok = r.status >= 200 && r.status < 300
    return {
      endpoint: 'GET /v1/models?limit=1',
      ok,
      httpStatus: r.status,
      elapsedMs,
      ...(ok ? {} : { responseBody: r.data }),
    }
  } catch (e) {
    const elapsedMs = Date.now() - t0
    if (axios.isAxiosError(e)) {
      return {
        endpoint: 'GET /v1/models?limit=1',
        ok: false,
        elapsedMs,
        error: e.message,
        ...(e.code ? { code: e.code } : {}),
      }
    }
    return {
      endpoint: 'GET /v1/models?limit=1',
      ok: false,
      elapsedMs,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}
