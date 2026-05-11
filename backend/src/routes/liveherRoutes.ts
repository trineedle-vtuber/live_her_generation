import { readFile, writeFile } from 'fs/promises'
import { join, basename, resolve as resolvePath } from 'path'
import { Router } from 'express'
import multer from 'multer'
import { existsSync, statSync } from 'fs'
import {
  getComfyUiApiUrl,
  getMoodyWorkflowApiPath,
  getBytePlusApiBase,
  getArkApiKey,
  getSeedreamApiModel,
  getProjectDriveRoot,
} from '../config.js'
import { comfyService } from '../comfy/comfyService.js'
import { comfyManager } from '../comfy/comfyManager.js'
import { instanceQueueManager } from '../comfy/instanceQueueManager.js'
import { podUsageTracker } from '../comfy/podUsageTracker.js'
import { runPodService } from '../comfy/runpodService.js'
import {
  DEFAULT_FACE_SWAP_PREFIX,
  MOODY_NODE_IDS,
} from '../liveher/constants.js'
import { generateSeedreamImage } from '../seedream/seedreamClient.js'
import {
  downloadToBuffer,
  ensureDirectory,
  ensureFilenameWithExt,
  resolveTargetDir,
} from '../liveher/saveMedia.js'
import {
  createSpotFolderStructure,
  resolveSpotWorkspacePaths,
  validateSpotWorkspace,
  listCharacters,
  listSpots,
} from '../liveher/workspaceService.js'
import { SPOT_CATEGORY_FOLDERS } from '../liveher/folderLayout.js'
import { getLiveHerDriveRoot } from '../config.js'
import {
  adultVideoBatchService,
  type BatchDuration,
  type BatchResolution,
} from '../liveher/adultVideoBatch.js'
import {
  adultRefBatchService,
  type SeedMode as AdultRefSeedMode,
} from '../liveher/adultRefBatch.js'
import {
  isFaceMaskAvailable,
  runFaceMaskPreview,
} from '../liveher/faceMaskRunner.js'
import { faceSwapBatchService } from '../liveher/faceSwapBatch.js'
import {
  applyFaceSwapLorasToPrompt,
  type FaceSwapLoraEntry,
} from '../liveher/faceSwapLora.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
})

const DATA_DIR = join(process.cwd(), 'data', 'liveher')

export const liveherRouter = Router()

liveherRouter.get('/workspace/root', (_req, res) => {
  const projectRoot = getProjectDriveRoot()
  const liveherRoot = getLiveHerDriveRoot()
  const overridden = liveherRoot !== projectRoot
  res.json({
    path: liveherRoot,
    projectDriveRoot: projectRoot,
    envKey: overridden ? 'LIVEHER_DRIVE_ROOT' : 'PROJECT_DRIVE_ROOT',
    overridden,
    subfolders: [...SPOT_CATEGORY_FOLDERS],
    hint:
      'auto-comfy 와 폴더 트리를 공유하려면 PROJECT_DRIVE_ROOT 만 설정하세요. LiveHer 출력만 분리하려면 LIVEHER_DRIVE_ROOT 를 별도 지정하면 됩니다.',
  })
})

/** 캐릭터(루트 직속 디렉터리) 목록 */
liveherRouter.get('/workspace/characters', async (_req, res) => {
  try {
    const characters = await listCharacters()
    res.json({ success: true, characters })
  } catch (e) {
    res.status(500).json({
      success: false,
      error: e instanceof Error ? e.message : 'failed to list characters',
    })
  }
})

/** 캐릭터 아래 spot (배너 제외) */
liveherRouter.get(
  '/workspace/characters/:character/spots',
  async (req, res) => {
    try {
      const spots = await listSpots(decodeURIComponent(req.params.character))
      res.json({ success: true, spots })
    } catch (e) {
      res.status(500).json({
        success: false,
        error: e instanceof Error ? e.message : 'failed to list spots',
      })
    }
  },
)

/** spot 존재 검증 + 카테고리별 절대경로 응답 (`liveher test 2` / auto-comfy 표준). */
liveherRouter.get('/workspace/resolve', async (req, res) => {
  const character = String(req.query.character ?? '').trim()
  const spot = String(req.query.spot ?? '').trim()
  if (!character || !spot) {
    res.status(400).json({
      success: false,
      error: 'character and spot query params are required',
    })
    return
  }
  const result = await validateSpotWorkspace(character, spot)
  if (!result.ok || !result.paths) {
    res.status(400).json({
      success: false,
      error: result.error ?? 'invalid workspace',
      paths: resolveSpotWorkspacePaths(character, spot),
    })
    return
  }
  res.json({ success: true, paths: result.paths })
})

/** 캐릭터 + 스팟 입력으로 폴더 구조 + 빈 프리셋 자동 생성. */
liveherRouter.post('/workspace/create-folders', async (req, res) => {
  try {
    const body = req.body as { character?: string; spots?: unknown }
    const character = typeof body.character === 'string' ? body.character : ''
    const spots = Array.isArray(body.spots)
      ? body.spots.filter(
          (s): s is string => typeof s === 'string' && s.trim() !== '',
        )
      : []
    const result = await createSpotFolderStructure(character, spots)
    res.json({ success: true, ...result })
  } catch (e) {
    res.status(400).json({
      success: false,
      error: e instanceof Error ? e.message : 'failed to create folders',
    })
  }
})

liveherRouter.get('/data/dataset-angles', async (_req, res) => {
  try {
    const raw = await readFile(join(DATA_DIR, 'dataset-angle-prompts.json'), 'utf-8')
    res.type('json').send(raw)
  } catch {
    res.status(404).json({ error: 'dataset-angle-prompts.json not found' })
  }
})

liveherRouter.get('/data/adult-poses', async (_req, res) => {
  try {
    const raw = await readFile(join(DATA_DIR, 'adult-pose-prompts.json'), 'utf-8')
    res.type('json').send(raw)
  } catch {
    res.status(404).json({ error: 'adult-pose-prompts.json not found' })
  }
})

/** 성인용 영상 자동화에서 쓰는 포즈 프롬프트 (auto-comfy `pose-config.json` 1:1 사본). */
liveherRouter.get('/data/adult-video-prompts', async (_req, res) => {
  try {
    const raw = await readFile(
      join(DATA_DIR, 'adult-video-prompts.json'),
      'utf-8',
    )
    res.type('json').send(raw)
  } catch {
    res.status(404).json({ error: 'adult-video-prompts.json not found' })
  }
})

const ADULT_VIDEO_PROMPTS_PATH = join(DATA_DIR, 'adult-video-prompts.json')

/** 성인용 영상 자동화: 입력 폴더 스캔 (`<folder>/<pose>/img.png`). */
liveherRouter.post('/adult-video-batch/scan', async (req, res) => {
  try {
    const folderPath = String(req.body?.folderPath ?? '').trim()
    if (!folderPath) {
      res.status(400).json({ error: 'folderPath is required' })
      return
    }
    const images = await adultVideoBatchService.scanFolder(folderPath)
    res.json({ success: true, images, count: images.length })
  } catch (e) {
    res.status(500).json({
      success: false,
      error: e instanceof Error ? e.message : 'scan failed',
    })
  }
})

function parseVideosPerImage(raw: unknown): number {
  const n = typeof raw === 'string' ? parseInt(raw, 10) : Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 3
  return Math.max(1, Math.min(6, Math.floor(n)))
}

function parseDuration(raw: unknown): BatchDuration {
  const n = typeof raw === 'string' ? parseInt(raw, 10) : Number(raw)
  return n === 8 ? 8 : 5
}

function parseResolution(raw: unknown): BatchResolution {
  return raw === '720p' ? '720p' : '480p'
}

/** 배치 작업 생성 + 즉시 실행 시작. */
liveherRouter.post('/adult-video-batch/start', async (req, res) => {
  try {
    await adultVideoBatchService.ensurePoseConfig(ADULT_VIDEO_PROMPTS_PATH)
    const folderPath = String(req.body?.folderPath ?? '').trim()
    const outputFolderPath = String(req.body?.outputFolderPath ?? '').trim()
    const prefixPrompt = String(req.body?.prefixPrompt ?? '').trim()

    if (!folderPath) {
      res.status(400).json({ error: 'folderPath is required' })
      return
    }
    if (!outputFolderPath) {
      res.status(400).json({ error: 'outputFolderPath is required' })
      return
    }
    if (!prefixPrompt) {
      res.status(400).json({ error: 'prefixPrompt is required' })
      return
    }

    const job = await adultVideoBatchService.createJob({
      folderPath,
      outputFolderPath,
      prefixPrompt,
      videosPerImage: parseVideosPerImage(req.body?.videosPerImage),
      duration: parseDuration(req.body?.duration),
      resolution: parseResolution(req.body?.resolution),
    })
    adultVideoBatchService.startJob(job.id)
    res.json({ success: true, jobId: job.id, job })
  } catch (e) {
    res.status(500).json({
      success: false,
      error: e instanceof Error ? e.message : 'start failed',
    })
  }
})

liveherRouter.post('/adult-video-batch/:jobId/pause', (req, res) => {
  try {
    adultVideoBatchService.pauseJob(req.params.jobId)
    res.json({ success: true })
  } catch (e) {
    res.status(400).json({
      success: false,
      error: e instanceof Error ? e.message : 'pause failed',
    })
  }
})

liveherRouter.post('/adult-video-batch/:jobId/resume', (req, res) => {
  try {
    adultVideoBatchService.resumeJob(req.params.jobId)
    res.json({ success: true })
  } catch (e) {
    res.status(400).json({
      success: false,
      error: e instanceof Error ? e.message : 'resume failed',
    })
  }
})

liveherRouter.post('/adult-video-batch/:jobId/stop', (req, res) => {
  try {
    adultVideoBatchService.stopJob(req.params.jobId)
    res.json({ success: true })
  } catch (e) {
    res.status(400).json({
      success: false,
      error: e instanceof Error ? e.message : 'stop failed',
    })
  }
})

liveherRouter.get('/adult-video-batch/:jobId/status', (req, res) => {
  const job = adultVideoBatchService.getJob(req.params.jobId)
  if (!job) {
    res.status(404).json({ success: false, error: 'job not found' })
    return
  }
  res.json({ success: true, job })
})

liveherRouter.get('/adult-video-batch/jobs', (_req, res) => {
  res.json({ success: true, jobs: adultVideoBatchService.getAllJobs() })
})

// ─── 성인 레퍼런스 자동화 (ZImageSpicy 다중 포즈 배치) ─────────────────────────

const ADULT_REF_PROMPTS_PATH = join(DATA_DIR, 'adult-pose-prompts.json')

function parseSeedMode(raw: unknown): AdultRefSeedMode {
  return raw === 'fixed' ? 'fixed' : 'random'
}

liveherRouter.post('/adult-ref-batch/start', async (req, res) => {
  try {
    await adultRefBatchService.ensurePoseConfig(ADULT_REF_PROMPTS_PATH)
    const characterPrefix = String(req.body?.characterPrefix ?? '').trim()
    const commonSuffix = String(req.body?.commonSuffix ?? '').trim()
    const outputDir = String(req.body?.outputDir ?? '').trim()
    const size = String(req.body?.size ?? '').trim() || '1024*1024'
    const seedsPerPoseRaw = req.body?.seedsPerPose
    const seedsPerPose =
      typeof seedsPerPoseRaw === 'string'
        ? parseInt(seedsPerPoseRaw, 10)
        : Number(seedsPerPoseRaw)
    const seedMode = parseSeedMode(req.body?.seedMode)
    const posesRaw = req.body?.poses
    const poses: string[] = Array.isArray(posesRaw)
      ? posesRaw.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      : []

    if (!outputDir) {
      res.status(400).json({ error: 'outputDir is required' })
      return
    }
    if (poses.length === 0) {
      res.status(400).json({ error: 'poses must be a non-empty array' })
      return
    }

    // Validate that requested poses exist in config; warn-only for missing.
    const known = new Set(adultRefBatchService.getPoseNames())
    const missing = poses.filter((p) => !known.has(p))

    const job = adultRefBatchService.createJob({
      characterPrefix,
      commonSuffix,
      poses,
      seedsPerPose: Number.isFinite(seedsPerPose) ? seedsPerPose : 3,
      size,
      outputDir,
      seedMode,
    })
    adultRefBatchService.startJob(job.id)
    res.json({
      success: true,
      jobId: job.id,
      job,
      ...(missing.length > 0 ? { warning: `Unknown poses (will be skipped): ${missing.join(', ')}` } : {}),
    })
  } catch (e) {
    res.status(500).json({
      success: false,
      error: e instanceof Error ? e.message : 'start failed',
    })
  }
})

liveherRouter.post('/adult-ref-batch/:jobId/pause', (req, res) => {
  try {
    adultRefBatchService.pauseJob(req.params.jobId)
    res.json({ success: true })
  } catch (e) {
    res.status(400).json({
      success: false,
      error: e instanceof Error ? e.message : 'pause failed',
    })
  }
})

liveherRouter.post('/adult-ref-batch/:jobId/resume', (req, res) => {
  try {
    adultRefBatchService.resumeJob(req.params.jobId)
    res.json({ success: true })
  } catch (e) {
    res.status(400).json({
      success: false,
      error: e instanceof Error ? e.message : 'resume failed',
    })
  }
})

liveherRouter.post('/adult-ref-batch/:jobId/stop', (req, res) => {
  try {
    adultRefBatchService.stopJob(req.params.jobId)
    res.json({ success: true })
  } catch (e) {
    res.status(400).json({
      success: false,
      error: e instanceof Error ? e.message : 'stop failed',
    })
  }
})

liveherRouter.get('/adult-ref-batch/:jobId/status', (req, res) => {
  const job = adultRefBatchService.getJob(req.params.jobId)
  if (!job) {
    res.status(404).json({ success: false, error: 'job not found' })
    return
  }
  res.json({ success: true, job })
})

liveherRouter.get('/adult-ref-batch/jobs', (_req, res) => {
  res.json({ success: true, jobs: adultRefBatchService.getAllJobs() })
})

/**
 * 원격 URL / data URI 를 outputFolder + (선택) subfolder 로 저장.
 * auto-comfy `fileWorkflowRoutes` 의 /save-video 와 같은 패턴 — 더 일반화한 버전.
 *
 * Body:
 *   url       : http(s) URL 또는 `data:` URI (필수)
 *   folderPath: 저장할 절대/상대 폴더 (필수)
 *   subfolder : (선택) folderPath 아래 하위 폴더, `/` 로 중첩 가능
 *   fileName  : (선택) 파일명 (확장자는 contentType/URL에서 추론)
 *   defaultBase: (선택) fileName 미지정 시 사용할 기본 베이스명
 */
liveherRouter.post('/workspace/save-media', async (req, res) => {
  try {
    const url = String(req.body?.url ?? '').trim()
    const folderPath = String(req.body?.folderPath ?? '').trim()
    const subfolder =
      typeof req.body?.subfolder === 'string' ? req.body.subfolder : ''
    const fileName =
      typeof req.body?.fileName === 'string' ? req.body.fileName : ''
    const defaultBase =
      typeof req.body?.defaultBase === 'string' && req.body.defaultBase.trim()
        ? req.body.defaultBase.trim()
        : 'liveher'

    if (!url) {
      res.status(400).json({ error: 'url is required' })
      return
    }
    if (!folderPath) {
      res.status(400).json({ error: 'folderPath is required' })
      return
    }

    const targetDir = resolveTargetDir(folderPath, subfolder)
    await ensureDirectory(targetDir)

    const { buffer, contentType } = await downloadToBuffer(url)
    const finalName = ensureFilenameWithExt(
      fileName,
      contentType,
      url,
      defaultBase,
    )

    const fullPath = join(targetDir, finalName)
    await writeFile(fullPath, buffer)

    res.json({
      success: true,
      path: fullPath,
      bytes: buffer.length,
      contentType,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'save-media failed'
    res.status(500).json({ error: msg })
  }
})

/** 로컬 출력 폴더에 UTF-8 텍스트 저장 (URL 목록 등). */
liveherRouter.post('/workspace/save-text', async (req, res) => {
  try {
    const folderPath = String(req.body?.folderPath ?? '').trim()
    let fileName = String(req.body?.fileName ?? 'liveher-log.txt').trim()
    const content = typeof req.body?.content === 'string' ? req.body.content : ''
    if (!folderPath) {
      res.status(400).json({ error: 'folderPath is required' })
      return
    }
    fileName = basename(fileName.replace(/[/\\]/g, '')) || 'liveher-log.txt'
    const resolved = resolvePath(folderPath)
    if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
      res.status(400).json({
        error: 'folderPath must be an existing directory',
      })
      return
    }
    const full = join(resolved, fileName.slice(0, 240))
    await writeFile(full, content, 'utf-8')
    res.json({ success: true, path: full })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'write failed'
    res.status(500).json({ error: msg })
  }
})

liveherRouter.post(
  '/seedream/dataset-run',
  upload.single('image'),
  async (req, res) => {
    try {
      const apiKey = getArkApiKey()
      if (!apiKey) {
        res.status(503).json({ error: 'ARK_API_KEY is not configured' })
        return
      }

      const file = req.file
      if (!file?.buffer) {
        res.status(400).json({ error: 'image file required (field: image)' })
        return
      }

      const mime = file.mimetype || 'image/png'
      const dataUrl = `data:${mime};base64,${file.buffer.toString('base64')}`

      let angles: string[] = []
      const anglesRaw = req.body?.angles
      if (typeof anglesRaw === 'string') {
        try {
          angles = JSON.parse(anglesRaw) as string[]
        } catch {
          angles = anglesRaw.split(/[\s,]+/).filter(Boolean)
        }
      } else if (Array.isArray(anglesRaw)) {
        angles = anglesRaw.map(String)
      }

      if (angles.length < 1) {
        res.status(400).json({ error: 'angles required (JSON array or comma-separated)' })
        return
      }

      let promptsConfig: Record<string, { prompt?: string; size?: string }> =
        {}
      try {
        const raw = await readFile(
          join(DATA_DIR, 'dataset-angle-prompts.json'),
          'utf-8',
        )
        promptsConfig = JSON.parse(raw) as Record<
          string,
          { prompt?: string; size?: string }
        >
      } catch {
        /* use inline prompts only */
      }

      const globalPrefix =
        typeof req.body?.prefix === 'string' ? req.body.prefix.trim() : ''
      const globalSuffix =
        typeof req.body?.suffix === 'string' ? req.body.suffix.trim() : ''

      const apiBase = getBytePlusApiBase()
      const arkModel = getSeedreamApiModel()

      const results: Array<{
        angle: string
        ok: boolean
        imageUrls?: string[]
        taskId?: string
        error?: string
      }> = []

      for (const angle of angles) {
        const entry = promptsConfig[angle]
        const bodyPrompt =
          typeof req.body?.[`prompt_${angle}`] === 'string'
            ? (req.body[`prompt_${angle}`] as string)
            : undefined
        const anglePrompt =
          bodyPrompt?.trim() || entry?.prompt || `${angle}, transparent background, character turnaround sheet`

        const fullPrompt = [globalPrefix, anglePrompt, globalSuffix]
          .filter(Boolean)
          .join('\n')

        try {
          const { imageUrls, taskId } = await generateSeedreamImage({
            apiBase,
            apiKey,
            model: arkModel,
            referenceImageUrl: dataUrl,
            prompt: fullPrompt,
            ...(entry?.size ? { size: entry.size } : {}),
          })
          results.push({
            angle,
            ok: true,
            imageUrls,
            taskId,
          })
        } catch (e) {
          results.push({
            angle,
            ok: false,
            error: e instanceof Error ? e.message : String(e),
          })
        }
      }

      res.json({ success: true, results })
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'seedream failed'
      res.status(500).json({ error: msg })
    }
  },
)

// ─── face-mask preview & 폴더 배치 face-swap ──────────────────────────────────

liveherRouter.get('/face-mask/availability', (_req, res) => {
  const a = isFaceMaskAvailable()
  res.json({
    success: true,
    available: a.ok,
    ...(a.reason ? { reason: a.reason } : {}),
    pythonBin: process.env.FACEMASK_PYTHON_BIN ?? null,
  })
})

/**
 * 단일 이미지 → face_mask.py → RGBA PNG (얼굴 alpha=0). 반환은 PNG 바이트.
 * 프런트의 "단일 자동" 모드에서 미리보기/추가 브러시 합성용 베이스로 사용.
 */
liveherRouter.post(
  '/face-mask/preview',
  upload.single('image'),
  async (req, res) => {
    try {
      const file = req.file
      if (!file?.buffer) {
        res.status(400).json({ error: 'image multipart field required' })
        return
      }
      const soft =
        req.body?.soft === 'true' ||
        req.body?.soft === '1' ||
        req.body?.soft === true
      const result = await runFaceMaskPreview(
        file.originalname || 'preview.png',
        file.buffer,
        { soft },
      )
      res.setHeader('Content-Type', 'image/png')
      if (result.faceMissed) res.setHeader('X-Face-Missed', '1')
      res.send(result.buffer)
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'face-mask preview failed'
      console.error(e)
      res.status(500).json({ error: msg })
    }
  },
)

liveherRouter.post('/face-swap-batch/start', async (req, res) => {
  try {
    const inputDir = String(req.body?.inputDir ?? '').trim()
    const outputDir = String(req.body?.outputDir ?? '').trim()
    if (!inputDir) {
      res.status(400).json({ error: 'inputDir is required' })
      return
    }
    if (!outputDir) {
      res.status(400).json({ error: 'outputDir is required' })
      return
    }
    const job = await faceSwapBatchService.createJob({
      inputDir,
      outputDir,
      characterPrefix:
        typeof req.body?.characterPrefix === 'string'
          ? req.body.characterPrefix
          : '',
      extraPrefix:
        typeof req.body?.extraPrefix === 'string' ? req.body.extraPrefix : '',
      seed:
        req.body?.seed !== undefined && req.body?.seed !== ''
          ? Number(req.body.seed)
          : null,
      soft: Boolean(req.body?.soft),
      instanceId:
        typeof req.body?.instanceId === 'string'
          ? req.body.instanceId.trim() || null
          : null,
      autoStopPod: Boolean(req.body?.autoStopPod),
      chunkSize:
        req.body?.chunkSize !== undefined
          ? Number(req.body.chunkSize)
          : undefined,
      seedsPerImage:
        req.body?.seedsPerImage !== undefined
          ? Number(req.body.seedsPerImage)
          : undefined,
      // body.loras 가 명시적으로 안 오면 undefined → 워크플로우 기본 LoRA 유지.
      // 빈 배열이 오면 LoRA bypass.
      loras: Array.isArray(req.body?.loras) ? req.body.loras : undefined,
      saveMaskedImages: req.body?.saveMaskedImages !== false,
    })
    faceSwapBatchService.startJob(job.id)
    res.json({ success: true, jobId: job.id, job })
  } catch (e) {
    res.status(500).json({
      success: false,
      error: e instanceof Error ? e.message : 'start failed',
    })
  }
})

liveherRouter.post('/face-swap-batch/:jobId/pause', (req, res) => {
  try {
    faceSwapBatchService.pauseJob(req.params.jobId)
    res.json({ success: true })
  } catch (e) {
    res.status(400).json({
      success: false,
      error: e instanceof Error ? e.message : 'pause failed',
    })
  }
})

liveherRouter.post('/face-swap-batch/:jobId/resume', (req, res) => {
  try {
    faceSwapBatchService.resumeJob(req.params.jobId)
    res.json({ success: true })
  } catch (e) {
    res.status(400).json({
      success: false,
      error: e instanceof Error ? e.message : 'resume failed',
    })
  }
})

liveherRouter.post('/face-swap-batch/:jobId/stop', (req, res) => {
  try {
    faceSwapBatchService.stopJob(req.params.jobId)
    res.json({ success: true })
  } catch (e) {
    res.status(400).json({
      success: false,
      error: e instanceof Error ? e.message : 'stop failed',
    })
  }
})

liveherRouter.get('/face-swap-batch/:jobId/status', (req, res) => {
  const job = faceSwapBatchService.getJob(req.params.jobId)
  if (!job) {
    res.status(404).json({ success: false, error: 'job not found' })
    return
  }
  res.json({ success: true, job })
})

liveherRouter.get('/face-swap-batch/jobs', (_req, res) => {
  res.json({ success: true, jobs: faceSwapBatchService.getAllJobs() })
})

liveherRouter.post(
  '/faceswap/run',
  upload.single('image'),
  async (req, res) => {
    try {
      const file = req.file
      if (!file?.buffer) {
        res
          .status(400)
          .json({
            error:
              'PNG with alpha mask on inpaint region required (field: image)',
          })
        return
      }

      // Resolve which Comfy instance to run on:
      //  1. Caller-supplied `instanceId` (if registered) → manager
      //  2. else manager default (when any are registered)
      //  3. else legacy `comfyService` singleton + COMFYUI_API_URL env
      const requestedInstance =
        typeof req.body?.instanceId === 'string'
          ? req.body.instanceId.trim()
          : ''
      let comfy = comfyService
      let resolvedInstanceId: string | null = null
      let resolvedUrl = ''
      if (comfyManager.size() > 0) {
        const id = requestedInstance || comfyManager.getDefaultInstanceId()
        if (!comfyManager.hasInstance(id)) {
          res
            .status(400)
            .json({ error: `ComfyUI instance '${id}' not found` })
          return
        }
        comfy = comfyManager.getInstance(id)
        resolvedInstanceId = id
        resolvedUrl = comfy.getApiUrl()
      } else {
        const legacyUrl = getComfyUiApiUrl()
        if (!legacyUrl) {
          res
            .status(503)
            .json({ error: 'COMFYUI_API_URL is not configured' })
          return
        }
        comfyService.setApiUrl(legacyUrl)
        resolvedUrl = legacyUrl
      }

      // V2 file is exported in API JSON format already — load and parse directly.
      const apiPath = getMoodyWorkflowApiPath()
      if (!existsSync(apiPath)) {
        res
          .status(500)
          .json({
            error: `Moody workflow JSON not found at ${apiPath}. Set MOODY_WORKFLOW_API_JSON_PATH to an exported API JSON.`,
          })
        return
      }
      const promptBody = await readFile(apiPath, 'utf-8')

      const prompt = JSON.parse(promptBody) as Record<
        string,
        { class_type: string; inputs: Record<string, unknown> }
      >

      const loadId = MOODY_NODE_IDS.loadImage
      const prefixId = MOODY_NODE_IDS.additionalPromptPrefix

      const uploadName = `liveher_inpaint_${Date.now()}.png`
      const uploaded = await comfy.uploadImage(
        file.buffer,
        uploadName,
        '',
        'input',
        true,
      )

      const loadNode = prompt[loadId]
      if (!loadNode?.inputs) {
        res
          .status(500)
          .json({
            error: `Workflow missing LoadImage node ${loadId}.`,
          })
        return
      }
      loadNode.inputs.image = uploaded.name

      const prefixNode = prompt[prefixId]
      const userExtra =
        typeof req.body?.extraPrefix === 'string' ? req.body.extraPrefix.trim() : ''
      const characterPrefix =
        typeof req.body?.characterPrefix === 'string'
          ? req.body.characterPrefix.trim()
          : ''
      if (prefixNode?.inputs) {
        const prev = String(
          prefixNode.inputs.value ?? prefixNode.inputs.text ?? '',
        )
        // 순서: DEFAULT_FACE_SWAP_PREFIX → characterPrefix → extraPrefix → prev.
        const parts = [
          DEFAULT_FACE_SWAP_PREFIX,
          characterPrefix,
          userExtra,
          prev,
        ].filter((s) => s !== '')
        const merged = parts.join('\n')
        prefixNode.inputs.value = merged
        if ('text' in prefixNode.inputs) prefixNode.inputs.text = merged
      }

      const seedRaw = req.body?.seed
      if (seedRaw !== undefined && seedRaw !== '') {
        const seedNum = Number(seedRaw)
        if (Number.isFinite(seedNum)) {
          for (const [, node] of Object.entries(prompt)) {
            if (!node?.inputs) continue
            if ('seed' in node.inputs) node.inputs.seed = seedNum
            if ('noise_seed' in node.inputs) node.inputs.noise_seed = seedNum
          }
        }
      }

      // multipart 라 `loras` 는 JSON string 으로 들어온다. 명시 안 되면
      // (= 필드 자체가 없음) 워크플로우 기본 LoRA 를 그대로 사용한다.
      let lorasParsed: FaceSwapLoraEntry[] | undefined
      const lorasRaw = req.body?.loras
      if (typeof lorasRaw === 'string' && lorasRaw.trim() !== '') {
        try {
          const parsed = JSON.parse(lorasRaw)
          if (Array.isArray(parsed)) lorasParsed = parsed as FaceSwapLoraEntry[]
        } catch {
          /* malformed JSON → fall through (default LoRAs) */
        }
      } else if (Array.isArray(lorasRaw)) {
        lorasParsed = lorasRaw as FaceSwapLoraEntry[]
      }
      if (lorasParsed !== undefined) {
        applyFaceSwapLorasToPrompt(prompt, lorasParsed)
      }

      const autoStopPod = req.body?.autoStopPod === 'true' || req.body?.autoStopPod === true
      const podId = runPodService.extractPodIdFromUrl(resolvedUrl)
      let podAcquired = false
      if (autoStopPod && podId) {
        podUsageTracker.acquire(podId)
        podAcquired = true
      }

      try {
        // Serialize per-instance via queue manager so concurrent face-swap calls on
        // the same pod don't race each other (mirrors auto-comfy's flow).
        let exec: Awaited<ReturnType<typeof comfy.executeWorkflow>> | null = null
        let execError: unknown = null
        if (resolvedInstanceId) {
          await new Promise<void>((resolveQueue) => {
            instanceQueueManager.enqueue({
              jobId: `faceswap-${Date.now()}`,
              serviceType: 'face-swap',
              label: `FaceSwap (${file.originalname || uploadName})`,
              instanceId: resolvedInstanceId,
              onStart: async () => {
                try {
                  exec = await comfy.executeWorkflow(prompt)
                } catch (e) {
                  execError = e
                } finally {
                  resolveQueue()
                }
              },
            })
          })
        } else {
          exec = await comfy.executeWorkflow(prompt)
        }
        if (execError) throw execError
        if (!exec) throw new Error('faceswap execution returned no result')

      const saveId = MOODY_NODE_IDS.saveImageMain
      const imgs = exec.outputs[saveId]?.images
      const first = imgs?.[0]
      if (!first?.filename) {
        const keys = Object.keys(exec.outputs)
        res.json({
          success: true,
          prompt_id: exec.prompt_id,
          outputs: exec.outputs,
          warning:
            keys.length > 0
              ? `No image on Save node ${saveId}; output nodes: ${keys.join(', ')}`
              : undefined,
        })
        return
      }

      const qs = new URLSearchParams({
        filename: first.filename,
        subfolder: first.subfolder ?? '',
        type: first.type ?? 'output',
      }).toString()

      // Optional auto-save: download bytes from comfy and write to outputFolder.
      const outputFolder =
        typeof req.body?.outputFolder === 'string'
          ? req.body.outputFolder.trim()
          : ''
      const subfolderRaw =
        typeof req.body?.subfolder === 'string' ? req.body.subfolder.trim() : ''
      let savedPath: string | undefined
      let saveError: string | undefined
      if (outputFolder) {
        try {
          const targetDir = subfolderRaw
            ? resolveTargetDir(outputFolder, subfolderRaw)
            : resolvePath(outputFolder)
          await ensureDirectory(targetDir)
          const buf = await comfy.getImage(
            first.filename,
            first.subfolder ?? '',
            first.type ?? 'output',
          )
          const ts = new Date()
            .toISOString()
            .replace(/[:.]/g, '-')
            .slice(0, 19)
          const finalName = ensureFilenameWithExt(
            undefined,
            'image/png',
            first.filename,
            `faceswap-${ts}`,
          )
          const fullPath = join(targetDir, finalName)
          await writeFile(fullPath, buf)
          savedPath = fullPath
        } catch (e) {
          saveError = e instanceof Error ? e.message : 'auto-save failed'
        }
      }

        // After everything (including download) is done: optionally tear down the pod.
        let podStopped: boolean | undefined
        if (autoStopPod && podId) {
          const safeToStop = podUsageTracker.release(podId)
          podAcquired = false
          if (safeToStop) {
            podStopped = await runPodService.stopPod(podId)
          } else {
            podStopped = false
          }
        }

        res.json({
          success: true,
          prompt_id: exec.prompt_id,
          instanceId: resolvedInstanceId,
          image: {
            filename: first.filename,
            subfolder: first.subfolder,
            type: first.type,
          },
          previewUrl: `/api/comfy/image?${qs}${resolvedInstanceId ? `&instanceId=${encodeURIComponent(resolvedInstanceId)}` : ''}`,
          savedPath,
          ...(saveError ? { saveError } : {}),
          ...(podStopped !== undefined ? { podStopped } : {}),
        })
      } finally {
        // Release pod usage on errors so the count never leaks.
        if (podAcquired && podId) {
          podUsageTracker.release(podId)
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'faceswap failed'
      console.error(e)
      res.status(500).json({ error: msg })
    }
  },
)
