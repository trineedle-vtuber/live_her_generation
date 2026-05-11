import { Router, type Request, type Response } from 'express'
import { comfyService, type ComfyService } from '../comfy/comfyService.js'
import { comfyManager } from '../comfy/comfyManager.js'
import { instanceQueueManager } from '../comfy/instanceQueueManager.js'
import { runPodService } from '../comfy/runpodService.js'
import { fetchLoraList } from '../comfy/loraList.js'
import { getComfyUiApiUrl } from '../config.js'

export const comfyRouter = Router()

/**
 * Resolve the ComfyService to use for a request:
 * 1. If `?instanceId=` (or body.instanceId) targets a registered manager instance, use it.
 * 2. Else if any manager instances exist, fall back to the manager's default.
 * 3. Else fall back to the singleton `comfyService`, syncing its base URL from env
 *    (legacy single-instance behaviour).
 */
function resolveComfy(req: Request): {
  comfy: ComfyService
  instanceId: string | null
  url: string
} {
  const fromQuery =
    typeof req.query.instanceId === 'string' ? req.query.instanceId : ''
  const fromBody =
    req.body && typeof (req.body as Record<string, unknown>).instanceId === 'string'
      ? ((req.body as Record<string, unknown>).instanceId as string)
      : ''
  const requestedId = (fromQuery || fromBody || '').trim()

  if (comfyManager.size() > 0) {
    const id = requestedId || comfyManager.getDefaultInstanceId()
    if (!comfyManager.hasInstance(id)) {
      throw new Error(`ComfyUI instance '${id}' not found`)
    }
    const comfy = comfyManager.getInstance(id)
    return { comfy, instanceId: id, url: comfy.getApiUrl() }
  }

  // Legacy fallback: no manager instances registered, use singleton.
  const url = getComfyUiApiUrl()
  if (url) comfyService.setApiUrl(url)
  return { comfy: comfyService, instanceId: null, url }
}

function sendError(res: Response, e: unknown, fallback = 'request failed'): void {
  const msg = e instanceof Error ? e.message : fallback
  res.status(500).json({ success: false, error: msg })
}

// ─── Workflow execution ────────────────────────────────────────────────────────

comfyRouter.post('/queue', async (req, res) => {
  try {
    const workflow = req.body?.workflow
    if (!workflow) {
      res.status(400).json({ success: false, error: 'workflow is required' })
      return
    }
    const { comfy } = resolveComfy(req)
    const result = await comfy.queuePrompt(workflow)
    res.json({ success: true, data: result })
  } catch (e) {
    sendError(res, e, 'queue failed')
  }
})

comfyRouter.post('/execute', async (req, res) => {
  try {
    const workflow = req.body?.workflow
    if (!workflow) {
      res.status(400).json({ success: false, error: 'workflow is required' })
      return
    }
    const { comfy } = resolveComfy(req)
    const result = await comfy.executeWorkflow(workflow)
    res.json({ success: true, data: result })
  } catch (e) {
    sendError(res, e, 'execute failed')
  }
})

comfyRouter.get('/history', async (req, res) => {
  try {
    const { comfy } = resolveComfy(req)
    const history = await comfy.getHistory(undefined)
    res.json({ success: true, data: history })
  } catch (e) {
    sendError(res, e, 'history failed')
  }
})

comfyRouter.get('/history/:promptId', async (req, res) => {
  try {
    const { comfy } = resolveComfy(req)
    const history = await comfy.getHistory(req.params.promptId)
    res.json({ success: true, data: history })
  } catch (e) {
    sendError(res, e, 'history failed')
  }
})

comfyRouter.get('/image', async (req, res) => {
  try {
    const filename = req.query.filename
    if (!filename || typeof filename !== 'string') {
      res.status(400).json({ success: false, error: 'filename required' })
      return
    }
    const subfolder =
      typeof req.query.subfolder === 'string' ? req.query.subfolder : ''
    const type = typeof req.query.type === 'string' ? req.query.type : 'output'
    const { comfy } = resolveComfy(req)
    const buf = await comfy.getImage(filename, subfolder, type)
    const ext = filename.toLowerCase().split('.').pop()
    const contentType =
      ext === 'png'
        ? 'image/png'
        : ext === 'jpg' || ext === 'jpeg'
          ? 'image/jpeg'
          : ext === 'webp'
            ? 'image/webp'
            : 'application/octet-stream'
    res.setHeader('Content-Type', contentType)
    res.send(buf)
  } catch (e) {
    sendError(res, e, 'image fetch failed')
  }
})

comfyRouter.get('/object-info', async (req, res) => {
  try {
    const { comfy } = resolveComfy(req)
    const data = await comfy.getObjectInfo()
    res.json({ success: true, data })
  } catch (e) {
    sendError(res, e, 'object_info failed')
  }
})

comfyRouter.get('/info', (req, res) => {
  try {
    const { comfy, instanceId, url } = resolveComfy(req)
    res.json({
      success: true,
      data: {
        apiUrl: url,
        clientId: comfy.getClientId(),
        instanceId,
        managerSize: comfyManager.size(),
      },
    })
  } catch (e) {
    sendError(res, e, 'info failed')
  }
})

// ─── LoRA list (per instance) ──────────────────────────────────────────────────

comfyRouter.get('/loras', async (req, res) => {
  try {
    const { comfy, instanceId } = resolveComfy(req)
    const loras = await fetchLoraList(comfy)
    res.json({ success: true, instanceId, loras })
  } catch (e) {
    sendError(res, e, 'failed to load lora list')
  }
})

// ─── Comfy instance management ─────────────────────────────────────────────────

comfyRouter.get('/instances', (_req, res) => {
  res.json({
    success: true,
    instances: comfyManager.getAllInstances(),
    count: comfyManager.size(),
  })
})

comfyRouter.post('/instances', (req, res) => {
  try {
    const url = typeof req.body?.url === 'string' ? req.body.url : ''
    const name = typeof req.body?.name === 'string' ? req.body.name : undefined
    if (!url.trim()) {
      res.status(400).json({ success: false, error: 'url is required' })
      return
    }
    const instance = comfyManager.addInstance(url, name)
    res.json({ success: true, instance })
  } catch (e) {
    sendError(res, e, 'failed to add instance')
  }
})

comfyRouter.delete('/instances/:id', (req, res) => {
  try {
    const { id } = req.params
    if (!comfyManager.hasInstance(id)) {
      res.status(404).json({ success: false, error: `instance '${id}' not found` })
      return
    }
    comfyManager.removeInstance(id)
    res.json({ success: true })
  } catch (e) {
    sendError(res, e, 'failed to remove instance')
  }
})

comfyRouter.get('/instances/dashboard', (_req, res) => {
  const instances = comfyManager.getAllInstances()
  const queueStatus = instanceQueueManager.getAllStatus()
  const dashboard = instances.map((inst) => {
    const status = queueStatus[inst.id] ?? { running: null, pending: [] }
    return {
      ...inst,
      running: status.running
        ? {
            entryId: status.running.entryId,
            jobId: status.running.jobId,
            serviceType: status.running.serviceType,
            label: status.running.label,
            createdAt: status.running.createdAt,
          }
        : null,
      pending: status.pending.map((e) => ({
        entryId: e.entryId,
        jobId: e.jobId,
        serviceType: e.serviceType,
        label: e.label,
        createdAt: e.createdAt,
      })),
    }
  })
  res.json({ success: true, dashboard })
})

comfyRouter.post('/instances/dashboard/cancel/:entryId', (req, res) => {
  const { entryId } = req.params
  const removed = instanceQueueManager.cancel(entryId)
  if (!removed) {
    res
      .status(404)
      .json({ success: false, error: 'entry not found or already running' })
    return
  }
  res.json({ success: true })
})

// ─── RunPod ────────────────────────────────────────────────────────────────────

comfyRouter.post('/runpod/stop', async (req, res) => {
  try {
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : ''
    const podId = typeof req.body?.podId === 'string' ? req.body.podId.trim() : ''
    if (!url && !podId) {
      res
        .status(400)
        .json({ success: false, error: 'url or podId is required' })
      return
    }
    const stopped = url
      ? await runPodService.stopPodByComfyUrl(url)
      : await runPodService.stopPod(podId)
    res.json({ success: stopped })
  } catch (e) {
    sendError(res, e, 'runpod stop failed')
  }
})
