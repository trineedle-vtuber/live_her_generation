/**
 * Seedance 2.0 Fast 단일 생성 — `POST /api/seedance-fast`
 * (multipart 업로드, 성공 시 mp4 바이너리)
 */

export async function runSeedanceFast(formData: FormData): Promise<{
  blob: Blob
  taskId: string | null
}> {
  const res = await fetch('/api/seedance-fast', {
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
  const taskId = res.headers.get('X-Seedance-Task-Id')
  return { blob, taskId }
}
