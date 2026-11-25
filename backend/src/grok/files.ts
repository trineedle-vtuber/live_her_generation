import { getXaiApiKey, getXaiBaseUrl } from '../config.js'

const DEFAULT_EXPIRES_AFTER_SEC = 86_400

export type XaiUploadedFile = {
  id: string
  filename: string
  bytes?: number
  expiresAt?: number | null
}

function extractErrorMessage(data: unknown, fallback: string): string {
  if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>
    if (typeof o.message === 'string' && o.message.trim()) return o.message
    const err = o.error
    if (typeof err === 'string' && err.trim()) return err
    if (err && typeof err === 'object') {
      const e = err as Record<string, unknown>
      if (typeof e.message === 'string' && e.message.trim()) return e.message
    }
  }
  return fallback
}

export async function uploadXaiFile(params: {
  buffer: Buffer
  filename: string
  contentType?: string
  expiresAfterSeconds?: number
}): Promise<XaiUploadedFile> {
  const expiresAfter = Math.max(
    3600,
    Math.min(2_592_000, params.expiresAfterSeconds ?? DEFAULT_EXPIRES_AFTER_SEC),
  )
  const form = new FormData()
  // xAI: expires_after must appear before the file field.
  form.append('expires_after', String(expiresAfter))
  form.append('purpose', 'assistants')
  const bytes = new Uint8Array(params.buffer)
  form.append(
    'file',
    new Blob([bytes], {
      type: params.contentType || 'application/octet-stream',
    }),
    params.filename || 'upload.bin',
  )

  const res = await fetch(`${getXaiBaseUrl()}/files`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getXaiApiKey()}` },
    body: form,
  })
  const raw = await res.text()
  let data: Record<string, unknown> = {}
  try {
    data = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
  } catch {
    throw new Error(`Invalid JSON from xAI files (HTTP ${res.status})`)
  }
  if (!res.ok) {
    throw new Error(extractErrorMessage(data, `xAI file upload failed (HTTP ${res.status})`))
  }
  const id = typeof data.id === 'string' ? data.id : ''
  if (!id) throw new Error('xAI file upload returned no id')
  return {
    id,
    filename:
      typeof data.filename === 'string' && data.filename.trim()
        ? data.filename
        : params.filename,
    bytes: typeof data.bytes === 'number' ? data.bytes : params.buffer.length,
    expiresAt: typeof data.expires_at === 'number' ? data.expires_at : null,
  }
}
