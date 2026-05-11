import axios, { type AxiosInstance } from 'axios'

/**
 * RunPod REST API helper. Used to stop pods after a batch / face-swap finishes.
 * Mirrors `auto-comfy/backend/src/services/runpod.service.ts`.
 *
 * Reads RUNPOD_API_KEY from env at call time so changes via process.env are picked up.
 */
class RunPodService {
  private httpClient: AxiosInstance

  constructor() {
    this.httpClient = axios.create({
      baseURL: 'https://rest.runpod.io/v1',
      headers: { 'Content-Type': 'application/json' },
      timeout: 30_000,
    })
  }

  private getApiKey(): string {
    return (process.env.RUNPOD_API_KEY ?? '').trim()
  }

  /** Extract Pod ID from RunPod proxy URL (`https://<podId>-<port>.proxy.runpod.net`). */
  extractPodIdFromUrl(comfyUrl: string): string | null {
    if (!comfyUrl) return null
    try {
      const m = comfyUrl.match(
        /https?:\/\/([a-z0-9]+)-\d+\.proxy\.runpod\.net/i,
      )
      return m ? m[1] : null
    } catch {
      return null
    }
  }

  /** Extract port from RunPod proxy URL. */
  extractPortFromRunPodUrl(comfyUrl: string): string | null {
    if (!comfyUrl) return null
    try {
      const m = comfyUrl.match(
        /https?:\/\/[a-z0-9]+-(\d+)\.proxy\.runpod\.net/i,
      )
      return m ? m[1] : null
    } catch {
      return null
    }
  }

  /** Stop a pod by id. Returns true on success, false otherwise (no throw). */
  async stopPod(podId: string): Promise<boolean> {
    const apiKey = this.getApiKey()
    if (!apiKey) {
      console.warn('[runpod] Cannot stop pod: RUNPOD_API_KEY not configured')
      return false
    }
    if (!podId) return false
    try {
      console.log(`[runpod] Stopping pod ${podId}`)
      const response = await this.httpClient.post(
        `/pods/${podId}/stop`,
        {},
        { headers: { Authorization: `Bearer ${apiKey}` } },
      )
      const ok =
        response.status >= 200 && response.status < 300 ? true : false
      if (ok) {
        console.log(`[runpod] Pod ${podId} stopped`)
        return true
      }
      console.warn(
        `[runpod] Unexpected response stopping ${podId}:`,
        response.status,
        response.data,
      )
      return false
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error(`[runpod] Failed to stop pod ${podId}: ${msg}`)
      return false
    }
  }

  /** Stop pod by ComfyUI proxy URL (extracts podId then calls stopPod). */
  async stopPodByComfyUrl(comfyUrl: string): Promise<boolean> {
    const podId = this.extractPodIdFromUrl(comfyUrl)
    if (!podId) {
      console.warn(`[runpod] Could not extract podId from URL: ${comfyUrl}`)
      return false
    }
    return this.stopPod(podId)
  }
}

export const runPodService = new RunPodService()
