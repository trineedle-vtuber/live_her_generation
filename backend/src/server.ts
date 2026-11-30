import cors from 'cors'
import express from 'express'
import multer from 'multer'
import { serverPort } from './config.js'
import { presetsRouter } from './routes/presets.js'
import { comfyRouter } from './routes/comfyRoutes.js'
import { liveherRouter } from './routes/liveherRoutes.js'
import { installLiveHerSeedance } from './liveher/installLiveHerSeedance.js'
import { downloadToBuffer } from './liveher/saveMedia.js'
import { systemFolderRouter } from './routes/systemFolder.routes.js'
import { MuleRouterError } from './mulerouter/client.js'
import { editQwenImageSpicy, SEED_MAX } from './mulerouter/qwenEditSpicy.js'
import {
  generateZImageSpicy,
  parseSizeToDimensions,
} from './mulerouter/zImageSpicy.js'
import { generateWan26Image } from './mulerouter/wan26Image.js'
import { generateWan22I2vSpicy } from './mulerouter/wan22I2vSpicy.js'
import { generateWan27I2vSpicy } from './mulerouter/wan27I2vSpicy.js'
import {
  generateW30VideoProI2v,
  generateW30VideoReference,
  type W30ReferenceRatio,
  type W30ReferenceResolution,
} from './mulerouter/w30VideoPro.js'
import {
  generateSeedanceFastI2v,
  parseSeedanceRatio,
} from './seedance/seedanceVideoClient.js'
import {
  postGrokChat,
  type GrokChatMessage,
  type GrokContentPart,
} from './grok/chat.js'
import { uploadXaiFile } from './grok/files.js'
import { listGrokAgents, readGrokAgent } from './grok/agents.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
})

const grokFileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 64 * 1024 * 1024, files: 8 },
})

const wan30RefUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 10 },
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
const GROK_MAX_IMAGES = 8
const GROK_MAX_FILES = 8
const GROK_MAX_IMAGE_CHARS = 28_000_000
const GROK_FILE_ID_RE = /^[A-Za-z0-9._:-]{4,200}$/
const GROK_ALLOWED_ROLES = new Set<GrokChatMessage['role']>([
  'system',
  'user',
  'assistant',
])

function parseGrokImageUrl(raw: unknown): string | null {
  if (typeof raw === 'string' && raw.trim()) return raw.trim()
  if (raw && typeof raw === 'object') {
    const u = (raw as { url?: unknown }).url
    if (typeof u === 'string' && u.trim()) return u.trim()
  }
  return null
}

function isAllowedGrokImageUrl(url: string): boolean {
  if (/^https?:\/\//i.test(url)) return true
  return /^data:image\/(jpeg|jpg|png);base64,/i.test(url)
}

function parseGrokContent(
  content: unknown,
  index: number,
):
  | { ok: true; content: string | GrokContentPart[]; textChars: number }
  | { ok: false; error: string } {
  if (typeof content === 'string') {
    return { ok: true, content, textChars: content.length }
  }
  if (!Array.isArray(content) || content.length === 0) {
    return {
      ok: false,
      error: `messages[${index}].content must be a string or a non-empty array`,
    }
  }

  const parts: GrokContentPart[] = []
  let textChars = 0
  let imageCount = 0
  let fileCount = 0
  for (let j = 0; j < content.length; j++) {
    const part = content[j]
    if (typeof part !== 'object' || part === null) {
      return {
        ok: false,
        error: `messages[${index}].content[${j}] must be an object`,
      }
    }
    const rec = part as Record<string, unknown>
    const type = rec.type
    if (type === 'input_text' || type === 'text') {
      if (typeof rec.text !== 'string') {
        return {
          ok: false,
          error: `messages[${index}].content[${j}].text must be a string`,
        }
      }
      textChars += rec.text.length
      parts.push({ type: 'input_text', text: rec.text })
      continue
    }
    if (type === 'input_image' || type === 'image_url') {
      const imageUrl = parseGrokImageUrl(rec.image_url ?? rec.url)
      if (!imageUrl) {
        return {
          ok: false,
          error: `messages[${index}].content[${j}] needs image_url`,
        }
      }
      if (!isAllowedGrokImageUrl(imageUrl)) {
        return {
          ok: false,
          error: `messages[${index}].content[${j}].image_url must be http(s) or jpeg/png data URL`,
        }
      }
      if (imageUrl.length > GROK_MAX_IMAGE_CHARS) {
        return {
          ok: false,
          error: `messages[${index}].content[${j}] image exceeds 20MiB`,
        }
      }
      imageCount += 1
      if (imageCount > GROK_MAX_IMAGES) {
        return {
          ok: false,
          error: `At most ${GROK_MAX_IMAGES} images allowed`,
        }
      }
      const detailRaw = rec.detail
      const detail =
        detailRaw === 'low' || detailRaw === 'auto' || detailRaw === 'high'
          ? detailRaw
          : 'high'
      parts.push({ type: 'input_image', image_url: imageUrl, detail })
      continue
    }
    if (type === 'input_file') {
      const fileId =
        typeof rec.file_id === 'string' && rec.file_id.trim()
          ? rec.file_id.trim()
          : ''
      const fileUrl =
        typeof rec.file_url === 'string' && rec.file_url.trim()
          ? rec.file_url.trim()
          : ''
      if (!fileId && !fileUrl) {
        return {
          ok: false,
          error: `messages[${index}].content[${j}] needs file_id or file_url`,
        }
      }
      if (fileId && !GROK_FILE_ID_RE.test(fileId)) {
        return {
          ok: false,
          error: `messages[${index}].content[${j}].file_id is invalid`,
        }
      }
      if (fileUrl && !/^https?:\/\//i.test(fileUrl)) {
        return {
          ok: false,
          error: `messages[${index}].content[${j}].file_url must be http(s)`,
        }
      }
      fileCount += 1
      if (fileCount > GROK_MAX_FILES) {
        return {
          ok: false,
          error: `At most ${GROK_MAX_FILES} files allowed`,
        }
      }
      const filename =
        typeof rec.filename === 'string' && rec.filename.trim()
          ? rec.filename.trim()
          : undefined
      parts.push(
        fileId
          ? { type: 'input_file', file_id: fileId, filename }
          : { type: 'input_file', file_url: fileUrl, filename },
      )
      continue
    }
    return {
      ok: false,
      error: `messages[${index}].content[${j}].type must be input_text, input_image, or input_file`,
    }
  }
  return { ok: true, content: parts, textChars }
}

function parseGrokRequestBody(body: unknown):
  | { ok: true; messages: GrokChatMessage[]; model?: string; agent?: string }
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
    if (typeof role !== 'string' || !GROK_ALLOWED_ROLES.has(role as GrokChatMessage['role'])) {
      return {
        ok: false,
        error: `messages[${i}].role must be system, user, or assistant`,
      }
    }
    const parsedContent = parseGrokContent(rec.content, i)
    if (!parsedContent.ok) return parsedContent
    totalChars += parsedContent.textChars
    if (totalChars > GROK_MAX_TOTAL_CHARS) {
      return {
        ok: false,
        error: `Total message length exceeds ${GROK_MAX_TOTAL_CHARS} characters`,
      }
    }
    messages.push({
      role: role as GrokChatMessage['role'],
      content: parsedContent.content,
    })
  }

  const modelRaw = o.model
  const model =
    typeof modelRaw === 'string' && modelRaw.trim() !== ''
      ? modelRaw.trim()
      : undefined

  const agentRaw = o.agent
  const agent =
    typeof agentRaw === 'string' && agentRaw.trim() !== ''
      ? agentRaw.trim()
      : undefined

  return { ok: true, messages, model, agent }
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

app.post(
  '/api/grok-files',
  (req, res, next) => {
    grokFileUpload.array('files', 8)(req, res, (err) => {
      if (!err) {
        next()
        return
      }
      if (err instanceof multer.MulterError) {
        res.status(400).json({
          error:
            err.code === 'LIMIT_FILE_SIZE'
              ? 'File exceeds 64MB'
              : err.message,
        })
        return
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Upload failed',
      })
    })
  },
  async (req, res) => {
    try {
      const files = req.files
      if (!Array.isArray(files) || files.length === 0) {
        res.status(400).json({ error: 'files is required' })
        return
      }
      const uploaded = []
      for (const f of files) {
        uploaded.push(
          await uploadXaiFile({
            buffer: f.buffer,
            filename: f.originalname || 'upload.bin',
            contentType: f.mimetype,
          }),
        )
      }
      res.json({ files: uploaded })
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Unknown error'
      if (msg.includes('Missing XAI_API_KEY')) {
        res.status(503).json({ error: 'Grok is not configured (missing XAI_API_KEY)' })
        return
      }
      res.status(502).json({ error: msg })
    }
  },
)

app.get('/api/grok-agents', async (_req, res) => {
  try {
    const agents = await listGrokAgents()
    res.json({ agents })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Unknown error'
    res.status(500).json({ error: msg })
  }
})

app.post('/api/grok-chat', async (req, res) => {
  try {
    const parsed = parseGrokRequestBody(req.body)
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error })
      return
    }

    let messages = parsed.messages
    if (parsed.agent) {
      const agentPrompt = await readGrokAgent(parsed.agent)
      messages = [
        { role: 'system', content: agentPrompt },
        ...messages.filter((m) => m.role !== 'system'),
      ]
    }

    const result = await postGrokChat(messages, parsed.model)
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
    { name: 'lastImage', maxCount: 1 },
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

      const grouped = req.files as
        | Record<string, Express.Multer.File[]>
        | undefined
      const imageFile = grouped?.image?.[0]
      const lastImageFile = grouped?.lastImage?.[0]
      const lastImageUrlField =
        typeof req.body?.lastImageUrl === 'string'
          ? req.body.lastImageUrl.trim()
          : ''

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

      const durationRaw = parseInt(String(req.body?.duration ?? '5'), 10)
      const duration = Number.isFinite(durationRaw)
        ? Math.max(2, Math.min(15, durationRaw))
        : 5
      const resolution = req.body?.resolution === '1080p' ? '1080p' : '720p'
      const seed = parseOptionalSeed(req.body?.seed)

      const negativePrompt =
        typeof req.body?.negative_prompt === 'string'
          ? req.body.negative_prompt.trim()
          : ''

      const modelRaw = req.body?.model
      const model =
        modelRaw === 'wan22' || modelRaw === 'wan30' || modelRaw === 'seedance'
          ? modelRaw
          : 'wan27'

      const lastRaw = req.body?.useLastFrame
      const useLastFrame = !(
        lastRaw === false ||
        lastRaw === 'false' ||
        lastRaw === '0' ||
        lastRaw === 'off'
      )
      const lastSource = String(req.body?.lastFrameSource ?? 'same')
        .trim()
        .toLowerCase()
      let lastFrame: string | null = null
      if (
        (model === 'wan22' || model === 'seedance') &&
        useLastFrame
      ) {
        if (lastSource === 'custom') {
          if (lastImageFile) {
            const mime = lastImageFile.mimetype || 'application/octet-stream'
            lastFrame = `data:${mime};base64,${lastImageFile.buffer.toString('base64')}`
          } else if (lastImageUrlField) {
            lastFrame = lastImageUrlField
          } else {
            res.status(400).json({
              error:
                'Provide a last-frame image: multipart field "lastImage" or lastImageUrl',
            })
            return
          }
        } else {
          lastFrame = image
        }
      }

      let result
      if (model === 'wan22') {
        result = await generateWan22I2vSpicy({
          image,
          prompt,
          duration: duration >= 7 ? 8 : 5,
          resolution: resolution === '1080p' ? '720p' : resolution,
          seed,
          lastFrame,
          ...(negativePrompt ? { negativePrompt } : {}),
        })
      } else if (model === 'seedance') {
        const { videoUrl, taskId } = await generateSeedanceFastI2v({
          imageDataUri: image,
          prompt,
          duration,
          useLastFrame,
          lastFrameDataUri: lastFrame ?? undefined,
          negativePrompt: negativePrompt || undefined,
          ratio: parseSeedanceRatio(req.body?.seedanceRatio),
        })
        result = {
          videoUrls: [videoUrl],
          requestId: taskId,
          seed: 0,
        }
      } else if (model === 'wan30') {
        // Wan 3.0 Prime: MuleRouter w3.0-video-pro. negative_prompt 미지원이라 미전달.
        // 720p 선택 시 클라이언트에서 1080p 로 보정(w3.0-video-pro 는 1080p/2k/4k 만).
        result = await generateW30VideoProI2v({
          image,
          prompt,
          duration,
          resolution,
          seed,
        })
      } else {
        result = await generateWan27I2vSpicy({
          image,
          prompt,
          duration,
          resolution,
          seed,
          ...(negativePrompt ? { negativePrompt } : {}),
        })
      }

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

function fileToDataUri(file: Express.Multer.File): string {
  const mime = file.mimetype || 'application/octet-stream'
  return `data:${mime};base64,${file.buffer.toString('base64')}`
}

app.post(
  '/api/seedance-fast',
  upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'lastImage', maxCount: 1 },
    { name: 'images', maxCount: 9 },
  ]),
  async (req, res) => {
    try {
      const prompt =
        typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : ''
      if (!prompt) {
        res.status(400).json({ error: 'prompt is required' })
        return
      }

      const imageMode =
        String(req.body?.imageMode ?? 'frames').trim().toLowerCase() ===
        'reference'
          ? 'reference'
          : 'frames'
      const grouped = req.files as
        | Record<string, Express.Multer.File[]>
        | undefined

      const durationRaw = parseInt(String(req.body?.duration ?? '5'), 10)
      const duration = Number.isFinite(durationRaw) ? durationRaw : 5
      const ratio = parseSeedanceRatio(req.body?.seedanceRatio)
      const audioRaw = req.body?.generateAudio
      const generateAudio = !(
        audioRaw === false ||
        audioRaw === 'false' ||
        audioRaw === '0' ||
        audioRaw === 'off'
      )

      let result: { videoUrl: string; taskId: string }
      if (imageMode === 'reference') {
        const files = grouped?.images ?? []
        if (files.length === 0) {
          res.status(400).json({
            error: '레퍼런스 이미지를 1장 이상 첨부하세요. (최대 9장)',
          })
          return
        }
        if (files.length > 9) {
          res.status(400).json({ error: '레퍼런스 이미지는 최대 9장입니다.' })
          return
        }
        result = await generateSeedanceFastI2v({
          prompt,
          duration,
          ratio,
          generateAudio,
          referenceImageDataUris: files.map(fileToDataUri),
        })
      } else {
        const imageFile = grouped?.image?.[0]
        if (!imageFile) {
          res.status(400).json({ error: '첫 프레임 이미지를 첨부하세요.' })
          return
        }
        const lastRaw = req.body?.useLastFrame
        const useLastFrame = !(
          lastRaw === false ||
          lastRaw === 'false' ||
          lastRaw === '0' ||
          lastRaw === 'off'
        )
        const lastSource = String(req.body?.lastFrameSource ?? 'same')
          .trim()
          .toLowerCase()
        let lastFrameDataUri: string | undefined
        if (useLastFrame && lastSource === 'custom') {
          const lastImageFile = grouped?.lastImage?.[0]
          if (!lastImageFile) {
            res.status(400).json({ error: '끝 프레임 이미지를 첨부하세요.' })
            return
          }
          lastFrameDataUri = fileToDataUri(lastImageFile)
        }
        result = await generateSeedanceFastI2v({
          imageDataUri: fileToDataUri(imageFile),
          prompt,
          duration,
          useLastFrame,
          lastFrameDataUri,
          ratio,
          generateAudio,
        })
      }

      const dl = await downloadToBuffer(result.videoUrl)
      res.setHeader('Content-Type', 'video/mp4')
      res.setHeader('X-Seedance-Task-Id', result.taskId)
      res.send(dl.buffer)
    } catch (e) {
      handleError(res, e)
    }
  },
)

function parseHttpUrlList(raw: unknown, max: number): string[] {
  const values = Array.isArray(raw) ? raw : raw == null || raw === '' ? [] : [raw]
  return values
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean)
    .slice(0, max)
}

app.post(
  '/api/wan30-prime',
  wan30RefUpload.fields([{ name: 'images', maxCount: 10 }]),
  async (req, res) => {
    try {
      const prompt =
        typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : ''
      if (!prompt) {
        res.status(400).json({ error: 'prompt is required' })
        return
      }

      const grouped = req.files as
        | Record<string, Express.Multer.File[]>
        | undefined
      const imageFiles = grouped?.images ?? []
      const referenceVideos = parseHttpUrlList(req.body?.referenceVideos, 5)
      const referenceAudios = parseHttpUrlList(req.body?.referenceAudios, 5)
      const badVideo = referenceVideos.find((u) => !/^https?:\/\//i.test(u))
      const badAudio = referenceAudios.find((u) => !/^https?:\/\//i.test(u))
      if (badVideo || badAudio) {
        res.status(400).json({
          error: '레퍼런스 비디오와 오디오는 http(s) URL만 넣을 수 있습니다.',
        })
        return
      }
      if (
        imageFiles.length === 0 &&
        referenceVideos.length === 0 &&
        referenceAudios.length === 0
      ) {
        res.status(400).json({
          error: '레퍼런스 이미지, 비디오, 오디오 중 하나 이상을 넣으세요.',
        })
        return
      }

      const resolutionRaw = String(req.body?.resolution ?? '1080p')
        .trim()
        .toLowerCase()
      const resolution: W30ReferenceResolution =
        resolutionRaw === '2k' || resolutionRaw === '4k' ? resolutionRaw : '1080p'
      const ratioRaw = String(req.body?.ratio ?? 'adaptive').trim().toLowerCase()
      const ratio: W30ReferenceRatio =
        ratioRaw === '16:9' ||
        ratioRaw === '4:3' ||
        ratioRaw === '1:1' ||
        ratioRaw === '3:4' ||
        ratioRaw === '9:16'
          ? ratioRaw
          : 'adaptive'
      const durationRaw = Number(req.body?.duration)
      const duration = durationRaw === -1 ? -1 : durationRaw
      const audioOff =
        req.body?.audio === false ||
        req.body?.audio === 'false' ||
        req.body?.audio === '0' ||
        req.body?.audio === 'off'
      const extendOff =
        req.body?.promptExtend === false ||
        req.body?.promptExtend === 'false' ||
        req.body?.promptExtend === '0' ||
        req.body?.promptExtend === 'off'

      const result = await generateW30VideoReference({
        prompt,
        referenceImages: imageFiles.map(fileToDataUri),
        referenceVideos,
        referenceAudios,
        resolution,
        ratio,
        duration,
        audio: !audioOff,
        promptExtend: !extendOff,
        seed: parseOptionalSeed(req.body?.seed),
      })

      const videoUrl = result.videoUrls[0]
      if (!videoUrl) {
        throw new Error('Wan 3.0 Prime returned no video url')
      }
      const dl = await downloadToBuffer(videoUrl)
      res.setHeader('Content-Type', 'video/mp4')
      res.setHeader('X-Wan30-Task-Id', result.requestId ?? '')
      res.setHeader('X-Wan30-Seed', String(result.seed))
      res.send(dl.buffer)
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
