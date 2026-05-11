import { getMuleRouterApiKey, getMuleRouterBaseUrl } from '../config.js'

export class MuleRouterError extends Error {
  readonly status: number
  readonly detail?: string

  constructor(message: string, status: number, detail?: string) {
    super(message)
    this.name = 'MuleRouterError'
    this.status = status
    this.detail = detail
  }
}

export async function mulerouterPostJson(
  path: string,
  body: Record<string, unknown>,
): Promise<{ status: number; data: unknown }> {
  const url = `${getMuleRouterBaseUrl()}${path}`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getMuleRouterApiKey()}`,
    },
    body: JSON.stringify(body),
  })

  const raw = await res.text()
  let data: unknown
  try {
    data = raw ? (JSON.parse(raw) as unknown) : null
  } catch {
    throw new MuleRouterError(`Invalid JSON (HTTP ${res.status})`, res.status, raw.slice(0, 500))
  }

  return { status: res.status, data }
}

export async function mulerouterGetJson(path: string): Promise<{ status: number; data: unknown }> {
  const url = `${getMuleRouterBaseUrl()}${path}`
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${getMuleRouterApiKey()}`,
    },
  })

  const raw = await res.text()
  let data: unknown
  try {
    data = raw ? (JSON.parse(raw) as unknown) : null
  } catch {
    throw new MuleRouterError(`Invalid JSON (HTTP ${res.status})`, res.status, raw.slice(0, 500))
  }

  return { status: res.status, data }
}
