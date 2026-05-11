/**
 * Tracks RunPod usage across multiple concurrent jobs to prevent premature shutdown.
 * Mirrors `auto-comfy/backend/src/services/pod-usage-tracker.service.ts`.
 *
 * Each job that is about to use a pod calls `acquire(podId)`; when it finishes it calls
 * `release(podId)`. `release` returns true if the count dropped to 0 (safe to stop).
 */
class PodUsageTrackerService {
  private activePods: Map<string, number> = new Map()

  acquire(podId: string): void {
    if (!podId) return
    const current = this.activePods.get(podId) ?? 0
    this.activePods.set(podId, current + 1)
    console.log(`[pod-usage] ${podId} usage = ${current + 1}`)
  }

  /** Returns true when the pod has no more active jobs (safe to stop). */
  release(podId: string): boolean {
    if (!podId) return false
    const current = this.activePods.get(podId) ?? 0
    if (current <= 1) {
      this.activePods.delete(podId)
      console.log(`[pod-usage] ${podId} idle (safe to stop)`)
      return true
    }
    this.activePods.set(podId, current - 1)
    console.log(
      `[pod-usage] ${podId} still in use by ${current - 1} job(s) — NOT stopping`,
    )
    return false
  }

  getUsageCount(podId: string): number {
    return this.activePods.get(podId) ?? 0
  }

  isInUse(podId: string): boolean {
    return this.getUsageCount(podId) > 0
  }
}

export const podUsageTracker = new PodUsageTrackerService()
