/**
 * 성인용 영상 단일 생성 — `/api/liveher/adult-video-single/run`
 * (multipart 업로드, 성공 시 mp4 바이너리)
 */

const ROOT = '/api/liveher/adult-video-single'

export async function runAdultVideoSingle(formData: FormData): Promise<{
  blob: Blob
  seed: string | null
}> {
  const res = await fetch(`${ROOT}/run`, {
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
  const seed = res.headers.get('X-Adult-Video-Seed')
  return { blob, seed }
}
