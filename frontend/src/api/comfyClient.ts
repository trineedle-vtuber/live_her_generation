/**
 * Frontend client for `/api/comfy/*` endpoints (multi-instance + RunPod).
 *
 * Mirrors the slice of `auto-comfy/frontend/src/api/comfy-client.ts` we actually
 * need for the LiveHer pipeline (instance dashboard, lora list, runpod stop, info).
 */

export interface ComfyInstanceInfo {
  id: string
  url: string
  name: string
  podId?: string | null
  port?: string | null
}

export type DashboardServiceType =
  | 'face-swap'
  | 'adult-ref-batch'
  | 'adult-video-batch'

export interface DashboardEntry {
  entryId: string
  jobId: string
  serviceType: DashboardServiceType | string
  label: string
  createdAt: string
}

export interface DashboardInstance extends ComfyInstanceInfo {
  running: DashboardEntry | null
  pending: DashboardEntry[]
}

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text()
  let data: unknown
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { error: text }
  }
  if (!res.ok) {
    const err =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${res.status}`
    throw new Error(err)
  }
  return data as T
}

class ComfyClient {
  async getInstances(): Promise<ComfyInstanceInfo[]> {
    const res = await fetch('/api/comfy/instances')
    const data = await readJson<{ success: boolean; instances?: ComfyInstanceInfo[] }>(res)
    return data.instances ?? []
  }

  async addInstance(url: string, name?: string): Promise<ComfyInstanceInfo> {
    const res = await fetch('/api/comfy/instances', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, ...(name ? { name } : {}) }),
    })
    const data = await readJson<{ success: boolean; instance: ComfyInstanceInfo }>(res)
    return data.instance
  }

  async removeInstance(id: string): Promise<void> {
    const res = await fetch(`/api/comfy/instances/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
    await readJson<{ success: boolean }>(res)
  }

  async getDashboard(): Promise<DashboardInstance[]> {
    const res = await fetch('/api/comfy/instances/dashboard')
    const data = await readJson<{ success: boolean; dashboard?: DashboardInstance[] }>(res)
    return data.dashboard ?? []
  }

  async cancelEntry(entryId: string): Promise<void> {
    const res = await fetch(
      `/api/comfy/instances/dashboard/cancel/${encodeURIComponent(entryId)}`,
      { method: 'POST' },
    )
    await readJson<{ success: boolean }>(res)
  }

  async getLoras(instanceId?: string): Promise<string[]> {
    const qs = instanceId ? `?instanceId=${encodeURIComponent(instanceId)}` : ''
    const res = await fetch(`/api/comfy/loras${qs}`)
    const data = await readJson<{ success: boolean; loras?: string[] }>(res)
    return data.loras ?? []
  }

  /** Stop a RunPod by ComfyUI proxy URL (extracts pod id server-side). */
  async stopPodByUrl(url: string): Promise<boolean> {
    const res = await fetch('/api/comfy/runpod/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    })
    const data = await readJson<{ success: boolean }>(res)
    return Boolean(data.success)
  }

  /** Stop a RunPod by raw pod id. */
  async stopPodById(podId: string): Promise<boolean> {
    const res = await fetch('/api/comfy/runpod/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ podId }),
    })
    const data = await readJson<{ success: boolean }>(res)
    return Boolean(data.success)
  }
}

export const comfyClient = new ComfyClient()
