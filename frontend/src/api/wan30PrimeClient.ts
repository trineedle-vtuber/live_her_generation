/**
 * Wan 3.0 reference 모드 — `POST /api/wan30-prime`
 * (multipart 업로드, 성공 시 mp4 바이너리)
 */

export async function runWan30Prime(formData: FormData): Promise<{
  blob: Blob
  taskId: string | null
  seed: string | null
}> {
  const res = await fetch('/api/wan30-prime', {
    method: 'POST',
    body: formData,
  })

  const ct = (res.headers.get('Content-Type') ?? '').toLowerCase()

  if (!res.ok || ct.includes('application/json')) {
    let msg = `HTTP ${res.status}`
    try {
      const j = (await res.json()) as { error?: string }
      if (j.error) msg = j.error
    } catch {
      /* ignore */
    }
    throw new Error(msg)
  }

  const blob = await res.blob()
  return {
    blob,
    taskId: res.headers.get('X-Wan30-Task-Id'),
    seed: res.headers.get('X-Wan30-Seed'),
  }
}
