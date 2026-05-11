/**
 * 단일 이미지 → face_mask.py → RGBA PNG (얼굴 alpha=0).
 * 백엔드 [`/api/liveher/face-mask/preview`](../../../backend/src/routes/liveherRoutes.ts) 호출 래퍼.
 */

const ROOT = '/api/liveher/face-mask'

export interface FaceMaskAvailability {
  available: boolean
  reason?: string
  pythonBin: string | null
}

export interface FaceMaskPreviewResult {
  /** Object URL for the RGBA PNG (caller must `URL.revokeObjectURL`). */
  objectUrl: string
  blob: Blob
  faceMissed: boolean
}

class FaceMaskClient {
  async availability(): Promise<FaceMaskAvailability> {
    const res = await fetch(`${ROOT}/availability`)
    if (!res.ok) throw new Error(`availability check failed: ${res.status}`)
    const data = (await res.json()) as {
      available: boolean
      reason?: string
      pythonBin?: string | null
    }
    return {
      available: Boolean(data.available),
      reason: data.reason,
      pythonBin: data.pythonBin ?? null,
    }
  }

  async preview(file: File, soft: boolean): Promise<FaceMaskPreviewResult> {
    const fd = new FormData()
    fd.append('image', file)
    if (soft) fd.append('soft', 'true')
    const res = await fetch(`${ROOT}/preview`, {
      method: 'POST',
      body: fd,
    })
    if (!res.ok) {
      let message = `face-mask preview failed (${res.status})`
      try {
        const data = (await res.json()) as { error?: string }
        if (data.error) message = data.error
      } catch {
        /* non-json error body — keep default */
      }
      throw new Error(message)
    }
    const faceMissed = res.headers.get('x-face-missed') === '1'
    const blob = await res.blob()
    return { objectUrl: URL.createObjectURL(blob), blob, faceMissed }
  }
}

export const faceMaskClient = new FaceMaskClient()
