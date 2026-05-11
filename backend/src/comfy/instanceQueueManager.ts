import { v4 as uuidv4 } from 'uuid'

/**
 * Per-instance queue for ComfyUI jobs. Ensures only one workflow runs on a given
 * pod at a time; subsequent jobs targeting the same instance wait their turn.
 *
 * Mirrors `auto-comfy/backend/src/services/instance-queue-manager.service.ts`,
 * with the live_her-specific service types only.
 */

export type ServiceType = 'face-swap' | 'adult-ref-batch' | 'adult-video-batch'

export interface QueueEntry {
  entryId: string
  jobId: string
  serviceType: ServiceType
  label: string
  instanceId: string
  onStart: () => Promise<void>
  createdAt: Date
}

export interface InstanceQueueStatus {
  running: QueueEntry | null
  pending: QueueEntry[]
}

class InstanceQueueManager {
  private running = new Map<string, QueueEntry>()
  private queues = new Map<string, QueueEntry[]>()

  enqueue(entry: Omit<QueueEntry, 'entryId' | 'createdAt'>): string {
    const entryId = uuidv4()
    const full: QueueEntry = { ...entry, entryId, createdAt: new Date() }

    if (!this.running.has(entry.instanceId)) {
      this.running.set(entry.instanceId, full)
      this.runEntry(full)
      return entryId
    }

    if (!this.queues.has(entry.instanceId)) {
      this.queues.set(entry.instanceId, [])
    }
    this.queues.get(entry.instanceId)!.push(full)
    console.log(
      `[queue] ${entry.serviceType}:${entry.jobId} queued on ${entry.instanceId} (pending=${this.queues.get(entry.instanceId)!.length})`,
    )
    return entryId
  }

  /** Mark instance idle and start the next pending entry, if any. */
  release(instanceId: string): void {
    this.running.delete(instanceId)
    const queue = this.queues.get(instanceId)
    if (queue && queue.length > 0) {
      const next = queue.shift()!
      this.running.set(instanceId, next)
      console.log(
        `[queue] Starting next ${next.serviceType}:${next.jobId} on ${instanceId}`,
      )
      this.runEntry(next)
    }
  }

  /** Cancel a pending (not-yet-started) entry by entryId. */
  cancel(entryId: string): boolean {
    for (const queue of this.queues.values()) {
      const idx = queue.findIndex((e) => e.entryId === entryId)
      if (idx !== -1) {
        queue.splice(idx, 1)
        console.log(`[queue] Cancelled entry ${entryId}`)
        return true
      }
    }
    return false
  }

  /** Cancel all pending entries that share a jobId, across all instances. */
  cancelByJobId(jobId: string): number {
    let removed = 0
    for (const queue of this.queues.values()) {
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].jobId === jobId) {
          queue.splice(i, 1)
          removed++
        }
      }
    }
    return removed
  }

  getRunningEntry(instanceId: string): QueueEntry | null {
    return this.running.get(instanceId) ?? null
  }

  getInstanceStatus(instanceId: string): InstanceQueueStatus {
    return {
      running: this.running.get(instanceId) ?? null,
      pending: this.queues.get(instanceId) ?? [],
    }
  }

  getAllStatus(): Record<string, InstanceQueueStatus> {
    const result: Record<string, InstanceQueueStatus> = {}
    const ids = new Set([...this.running.keys(), ...this.queues.keys()])
    for (const id of ids) {
      result[id] = this.getInstanceStatus(id)
    }
    return result
  }

  /** Drop all state related to an instance (used when removing an instance). */
  removeInstance(instanceId: string): void {
    this.running.delete(instanceId)
    this.queues.delete(instanceId)
  }

  private runEntry(entry: QueueEntry): void {
    console.log(
      `[queue] Running ${entry.serviceType}:${entry.jobId} on ${entry.instanceId}`,
    )
    entry
      .onStart()
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err)
        console.error(
          `[queue] ${entry.serviceType}:${entry.jobId} failed: ${msg}`,
        )
      })
      .finally(() => {
        this.release(entry.instanceId)
      })
  }
}

export const instanceQueueManager = new InstanceQueueManager()
