import cors from 'cors'
import express from 'express'
import multer from 'multer'
import { serverPort } from './config.js'
import { presetsRouter } from './routes/presets.js'
import { comfyRouter } from './routes/comfyRoutes.js'
import { liveherRouter } from './routes/liveherRoutes.js'
import { installLiveHerSeedance } from './liveher/installLiveHerSeedance.js'
import { systemFolderRouter } from './routes/systemFolder.routes.js'
import { MuleRouterError } from './mulerouter/client.js'
import { editQwenImageSpicy, SEED_MAX } from './mulerouter/qwenEditSpicy.js'
import {
  generateZImageSpicy,
  parseSizeToDimensions,
} from './mulerouter/zImageSpicy.js'
import { generateWan26Image } from './mulerouter/wan26Image.js'
import { generateWan22I2vSpicy } from './mulerouter/wan22I2vSpicy.js'
import { postGrokChat, type GrokChatMessage } from './grok/chat.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
})

const app = express()
app.use(cors())
app.use(express.json({ limit: '50mb' }))

app.use('/api/presets', presetsRouter)
app.use('/api/comfy', comfyRouter)
app.use('/api/liveher', liveherRouter)
await installLiveHerSeedance(liveherRouter)
app.use('/api/system', systemFolderRouter)

function parseOptionalSeed(raw: unknown): number | undefined {
  if (raw === undefined || raw === '') return undefined
  const n = Number(raw)
  if (!Number.isFinite(n)) return undefined
  return Math.min(SEED_MAX, Math.max(0, Math.floor(n)))
}

const GROK_MAX_MESSAGES = 100
const GROK_MAX_TOTAL_CHARS = 50_000
const GROK_ALLOWED_ROLES = new Set<GrokChatMessage['role']>([
  'system',
  'user',
  'assistant',
])

function parseGrokRequestBody(body: unknown):
  | { ok: true; messages: GrokChatMessage[]; model?: string }
  | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null) {
    return { ok: false, error: 'Invalid JSON body' }
  }
  const o = body as Record<string, unknown>
  const rawMessages = o.messages
  if (!Array.isArray(rawMessages) || rawMessages.length < 1) {
    return { ok: false, error: 'messages must be a non-empty array' }
  }
  if (rawMessages.length > GROK_MAX_MESSAGES) {
    return {
      ok: false,
      error: `At most ${GROK_MAX_MESSAGES} messages allowed`,
    }
  }

  const messages: GrokChatMessage[] = []
  let totalChars = 0
  for (let i = 0; i < rawMessages.length; i++) {
    const m = rawMessages[i]
    if (typeof m !== 'object' || m === null) {
      return { ok: false, error: `messages[${i}] must be an object` }
    }
    const rec = m as Record<string, unknown>
    const role = rec.role
    const content = rec.content
    if (typeof role !== 'string' || !GROK_ALLOWED_ROLES.has(role as GrokChatMessage['role'])) {
      return {
        ok: false,
        error: `messages[${i}].role must be system, user, or assistant`,
      }
    }
    if (typeof content !== 'string') {
      return { ok: false, error: `messages[${i}].content must be a string` }
    }
    totalChars += content.length
    if (totalChars > GROK_MAX_TOTAL_CHARS) {
      return {
        ok: false,
        error: `Total message length exceeds ${GROK_MAX_TOTAL_CHARS} characters`,
      }
    }
    messages.push({ role: role as GrokChatMessage['role'], content })
  }

  const modelRaw = o.model
  const model =
    typeof modelRaw === 'string' && modelRaw.trim() !== ''
      ? modelRaw.trim()
      : undefined

  return { ok: true, messages, model }
}

app.post('/api/generate', async (req, res) => {
  try {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : ''
    if (!prompt) {
      res.status(400).json({ error: 'prompt is required' })
      return
    }
    const sizeStr =
      typeof req.body?.size === 'string' && req.body.size
        ? req.body.size
        : '1024*1024'
    const { width, height } = parseSizeToDimensions(sizeStr)

    const seed = parseOptionalSeed(req.body?.seed)

    const result = await generateZImageSpicy({
      prompt,
      width,
      height,
      seed,
    })
    res.json({
      imageUrl: result.imageUrls[0],
      imageUrls: result.imageUrls,
      requestId: result.requestId,
      seed: result.seed,
    })
  } catch (e) {
    handleError(res, e)
  }
})

app.post(
  '/api/edit',
  upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'images', maxCount: 3 },
  ]),
  async (req, res) => {
    try {
      const instruction =
        typeof req.body?.instruction === 'string' ? req.body.instruction.trim() : ''
      if (!instruction) {
        res.status(400).json({ error: 'instruction is required' })
        return
      }

      const images: string[] = []
      const grouped = req.files as
        | Record<string, Express.Multer.File[]>
        | undefined
      const fromMulti = grouped?.images
      const fromLegacySingle = grouped?.image
      const fileList =
        fromMulti && fromMulti.length > 0
          ? fromMulti
          : fromLegacySingle && fromLegacySingle.length > 0
            ? [fromLegacySingle[0]]
            : []

      for (const f of fileList) {
        const mime = f.mimetype || 'application/octet-stream'
        images.push(`data:${mime};base64,${f.buffer.toString('base64')}`)
      }

      const urlBlob =
        typeof req.body?.imageUrls === 'string' ? req.body.imageUrls : ''
      for (const line of urlBlob
        .split(/[\n\r,]+/)
        .map((s: string) => s.trim())
        .filter(Boolean)) {
        if (images.length >= 3) break
        images.push(line)
      }

      const legacyUrl =
        typeof req.body?.imageUrl === 'string' ? req.body.imageUrl.trim() : ''
      if (legacyUrl && images.length < 3) {
        images.push(legacyUrl)
      }

      if (images.length < 1) {
        res.status(400).json({
          error:
            'Provide 1–3 images: multipart fields "images" (or legacy "image") and/or imageUrls / imageUrl',
        })
        return
      }

      if (images.length > 3) {
        res.status(400).json({ error: 'At most 3 reference images allowed' })
        return
      }

      const seed = parseOptionalSeed(req.body?.seed)

      const negative =
        typeof req.body?.negative_prompt === 'string'
          ? req.body.negative_prompt.trim()
          : undefined

      const sizeRaw =
        typeof req.body?.size === 'string' ? req.body.size.trim() : ''
      const size = sizeRaw || undefined

      const nRaw = parseInt(String(req.body?.n ?? '1'), 10)
      const n = Number.isFinite(nRaw) ? nRaw : 1

      const disableSafety = req.body?.disableSafety === 'true'

      const result = await editQwenImageSpicy({
        images,
        prompt: instruction,
        seed,
        ...(negative ? { negativePrompt: negative } : {}),
        ...(size ? { size } : {}),
        n,
        ...(disableSafety ? { safetyFilter: false } : {}),
      })

      res.json({
        imageUrl: result.imageUrls[0],
        imageUrls: result.imageUrls,
        requestId: result.requestId,
        seed: result.seed,
      })
    } catch (e) {
      handleError(res, e)
    }
  },
)

app.post(
  '/api/wan26-image',
  upload.fields([{ name: 'images', maxCount: 2 }]),
  async (req, res) => {
    try {
      const prompt =
        typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : ''
      if (!prompt) {
        res.status(400).json({ error: 'prompt is required' })
        return
      }

      const images: string[] = []
      const grouped = req.files as
        | Record<string, Express.Multer.File[]>
        | undefined
      const fileList = grouped?.images ?? []

      for (const f of fileList) {
        const mime = f.mimetype || 'application/octet-stream'
        images.push(`data:${mime};base64,${f.buffer.toString('base64')}`)
      }

      if (images.length !== 2) {
        res.status(400).json({
          error:
            'Provide exactly 2 images: two multipart files in field "images".',
        })
        return
      }

      const negativeRaw =
        typeof req.body?.negative_prompt === 'string'
          ? req.body.negative_prompt.trim()
          : ''
      const sizeRaw =
        typeof req.body?.size === 'string' ? req.body.size.trim() : ''
      const size = sizeRaw || '1024*1536'

      const nRaw = parseInt(String(req.body?.n ?? '1'), 10)
      const n = Number.isFinite(nRaw) ? Math.min(4, Math.max(1, nRaw)) : 1

      const seed = parseOptionalSeed(req.body?.seed)
      /** 기본: upstream safety_filter 끔. 폼에서 `enableSafety=true` 일 때만 켬. */
      const enableSafety = req.body?.enableSafety === 'true'

      const result = await generateWan26Image({
        prompt,
        images,
        ...(negativeRaw ? { negativePrompt: negativeRaw } : {}),
        size,
        n,
        ...(seed !== undefined ? { seed } : {}),
        safetyFilter: enableSafety ? true : false,
      })

      res.json({
        imageUrl: result.imageUrls[0],
        imageUrls: result.imageUrls,
        requestId: result.requestId,
        seed: result.seed,
      })
    } catch (e) {
      handleError(res, e)
    }
  },
)

app.post('/api/grok-chat', async (req, res) => {
  try {
    const parsed = parseGrokRequestBody(req.body)
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error })
      return
    }

    const result = await postGrokChat(parsed.messages, parsed.model)
    res.json({
      reply: result.reply,
      model: result.model,
      finishReason: result.finishReason,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Unknown error'
    if (msg.includes('Missing XAI_API_KEY')) {
      res.status(503).json({ error: 'Grok is not configured (missing XAI_API_KEY)' })
      return
    }
    res.status(502).json({ error: msg })
  }
})

app.post(
  '/api/video',
  upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'last_frame', maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : ''
      if (!prompt) {
        res.status(400).json({ error: 'prompt is required' })
        return
      }

      const imageUrlField =
        typeof req.body?.imageUrl === 'string' ? req.body.imageUrl.trim() : ''
      const lastFrameUrlField =
        typeof req.body?.lastFrameUrl === 'string' ? req.body.lastFrameUrl.trim() : ''

      const grouped = req.files as
        | Record<string, Express.Multer.File[]>
        | undefined
      const imageFile = grouped?.image?.[0]
      const lastFrameFile = grouped?.last_frame?.[0]

      let image: string
      if (imageFile) {
        const mime = imageFile.mimetype || 'application/octet-stream'
        const b64 = imageFile.buffer.toString('base64')
        image = `data:${mime};base64,${b64}`
      } else if (imageUrlField) {
        image = imageUrlField
      } else {
        res.status(400).json({
          error:
            'Provide a first-frame image: multipart field "image" or imageUrl in body',
        })
        return
      }

      let lastFrame: string | undefined
      if (lastFrameFile) {
        const mime = lastFrameFile.mimetype || 'application/octet-stream'
        const b64 = lastFrameFile.buffer.toString('base64')
        lastFrame = `data:${mime};base64,${b64}`
      } else if (lastFrameUrlField) {
        lastFrame = lastFrameUrlField
      }

      const durationRaw = parseInt(String(req.body?.duration ?? '5'), 10)
      const duration: 5 | 8 = durationRaw === 8 ? 8 : 5
      const resolution = req.body?.resolution === '720p' ? '720p' : '480p'
      const seed = parseOptionalSeed(req.body?.seed)

      const result = await generateWan22I2vSpicy({
        image,
        ...(lastFrame ? { lastFrame } : {}),
        prompt,
        duration,
        resolution,
        seed,
      })

      res.json({
        videoUrl: result.videoUrls[0],
        videoUrls: result.videoUrls,
        requestId: result.requestId,
        seed: result.seed,
      })
    } catch (e) {
      handleError(res, e)
    }
  },
)

function handleError(res: express.Response, e: unknown) {
  if (e instanceof MuleRouterError) {
    res.status(e.status >= 400 && e.status < 600 ? e.status : 502).json({
      error: e.message,
      detail: e.detail,
    })
    return
  }
  const msg = e instanceof Error ? e.message : 'Unknown error'
  console.error(e)
  res.status(500).json({ error: msg })
}

app.listen(serverPort, () => {
  console.log(`API listening on http://localhost:${serverPort}`)
})
