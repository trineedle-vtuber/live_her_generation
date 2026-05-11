import { ComfyService } from './comfyService.js'
import { runPodService } from './runpodService.js'
import { instanceQueueManager } from './instanceQueueManager.js'

export interface ComfyInstance {
  id: string
  url: string
  name: string
  /** RunPod pod ID when URL is a RunPod proxy (e.g. `sxfk3cvhn9zjr6`); otherwise null. */
  podId: string | null
  /** Port from RunPod proxy URL when applicable. */
  port: string | null
}

/**
 * Multi-instance Comfy manager. Mirrors `auto-comfy/backend/src/services/comfy-manager.service.ts`.
 *
 * Loads numbered instances from env (`COMFYUI_API_URL_1`..`_N`, optional `COMFYUI_NAME_1`..)
 * at boot, plus a fallback for the legacy single-instance `COMFYUI_API_URL`. New instances
 * can be added/removed at runtime via the routes.
 */
class ComfyManagerService {
  private instances: Map<string, ComfyService> = new Map()
  private instanceInfo: Map<string, ComfyInstance> = new Map()

  constructor() {
    this.loadFromEnv()
  }

  private loadFromEnv(): void {
    const env = process.env
    let count = 0
    for (let i = 1; i <= 20; i++) {
      const url = (env[`COMFYUI_API_URL_${i}`] ?? '').trim()
      if (!url) continue
      const id = `comfy${i}`
      const name = (env[`COMFYUI_NAME_${i}`] ?? '').trim() || `ComfyUI Pod ${i}`
      this.registerInstance(id, url, name)
      count++
    }
    if (count === 0) {
      const legacy = (env.COMFYUI_API_URL ?? '').trim()
      if (legacy) {
        this.registerInstance('comfy1', legacy, 'ComfyUI Default')
        count++
      }
    }
    if (count === 0) {
      console.warn('[comfy-manager] No ComfyUI instances configured')
    } else {
      console.log(`[comfy-manager] Loaded ${count} instance(s)`)
    }
  }

  private registerInstance(id: string, url: string, name: string): void {
    const cleanUrl = url.replace(/\/$/, '')
    const podId = runPodService.extractPodIdFromUrl(cleanUrl)
    const port = runPodService.extractPortFromRunPodUrl(cleanUrl)
    this.instances.set(id, new ComfyService(cleanUrl, id))
    this.instanceInfo.set(id, { id, url: cleanUrl, name, podId, port })
    console.log(`[comfy-manager] Registered ${name} (${id}) -> ${cleanUrl}`)
  }

  getInstance(instanceId: string): ComfyService {
    const inst = this.instances.get(instanceId)
    if (!inst) throw new Error(`ComfyUI instance '${instanceId}' not found`)
    return inst
  }

  getInstanceInfo(instanceId: string): ComfyInstance | null {
    return this.instanceInfo.get(instanceId) ?? null
  }

  getAllInstances(): ComfyInstance[] {
    return Array.from(this.instanceInfo.values())
  }

  hasInstance(instanceId: string): boolean {
    return this.instances.has(instanceId)
  }

  /** Number of registered instances. */
  size(): number {
    return this.instances.size
  }

  getDefaultInstanceId(): string {
    const first = Array.from(this.instances.keys())[0]
    if (!first) throw new Error('No ComfyUI instances available')
    return first
  }

  getDefaultInstance(): ComfyService {
    return this.getInstance(this.getDefaultInstanceId())
  }

  /**
   * Resolve an optional `instanceId` argument:
   * - explicit id → that instance
   * - empty/missing → default
   * Throws if no instances are registered. Returns null if you want to fall back
   * to a single-shot `comfyService` for legacy callers — use `tryGetInstance` instead.
   */
  resolveInstanceId(maybeId?: string | null): string {
    if (maybeId && maybeId.trim()) return maybeId.trim()
    return this.getDefaultInstanceId()
  }

  /** Variant that returns null instead of throwing when nothing is registered. */
  tryGetInstance(maybeId?: string | null): ComfyService | null {
    if (this.instances.size === 0) return null
    const id =
      maybeId && maybeId.trim() ? maybeId.trim() : this.getDefaultInstanceId()
    return this.instances.get(id) ?? null
  }

  /** Add a new instance at runtime. Returns the auto-assigned id. */
  addInstance(url: string, name?: string): ComfyInstance {
    const cleanUrl = url.trim().replace(/\/$/, '')
    if (!cleanUrl) throw new Error('url is required')
    let max = 0
    for (const id of this.instances.keys()) {
      const m = id.match(/^comfy(\d+)$/)
      if (m) max = Math.max(max, Number(m[1]))
    }
    const id = `comfy${max + 1}`
    const displayName = (name ?? '').trim() || `ComfyUI Pod ${max + 1}`
    this.registerInstance(id, cleanUrl, displayName)
    const info = this.instanceInfo.get(id)!
    return info
  }

  removeInstance(instanceId: string): void {
    if (!this.instances.has(instanceId)) {
      throw new Error(`ComfyUI instance '${instanceId}' not found`)
    }
    this.instances.delete(instanceId)
    this.instanceInfo.delete(instanceId)
    instanceQueueManager.removeInstance(instanceId)
    console.log(`[comfy-manager] Removed ${instanceId}`)
  }
}

export const comfyManager = new ComfyManagerService()
