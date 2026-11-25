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
  getOpenAiApiKey,
  getOpenAiBaseUrl,
  getOpenAiImageRequestTimeoutMs,
} from '../config.js'
import { parseSeedanceRatio } from '../seedance/seedanceVideoClient.js'
import { comfyService } from '../comfy/comfyService.js'
import { comfyManager } from '../comfy/comfyManager.js'
import { instanceQueueManager } from '../comfy/instanceQueueManager.js'
import { podUsageTracker } from '../comfy/podUsageTracker.js'
import { runPodService } from '../comfy/runpodService.js'
import {
  DEFAULT_FACE_SWAP_PREFIX,
  MOODY_NODE_IDS,
} from '../liveher/constants.js'
import {
  generateSeedreamImage,
  generateSeedreamMultiRefImage,
  SEEDREAM_45_SIZE_4K_9_16,
} from '../seedream/seedreamClient.js'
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
  type AdultWanI2vModel,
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
import {
  OpenAiImagesRequestError,
  editGptImage2,
  generateGptImage2,
} from '../openai/gptImage2.js'
import { probeOpenAiModels } from '../openai/openaiHealth.js'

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

function parseWanModel(raw: unknown): AdultWanI2vModel {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
  if (
    s === 'wan27' ||
    s === '2.7' ||
    s === 'wan2.7' ||
    s === 'wan-27' ||
    s === 'wan 2.7'
  ) {
    return 'wan27'
  }
  return 'wan22'
}

function isSeedanceSingleModel(raw: unknown): boolean {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
  return (
    s === 'seedance' ||
    s === 'seedance-fast' ||
    s === 'seedance20' ||
    s === 'seedance-2.0-fast'
  )
}

function parseDurationForModel(
  raw: unknown,
  model: AdultWanI2vModel,
): number {
  const n = typeof raw === 'string' ? parseInt(raw, 10) : Number(raw)
  if (model === 'wan22') {
    return n === 8 ? 8 : 5
  }
  if (!Number.isFinite(n)) return 5
  return Math.max(2, Math.min(15, Math.floor(n)))
}

function parseResolutionForModel(
  raw: unknown,
  model: AdultWanI2vModel,
): string {
  if (model === 'wan22') {
    return raw === '720p' ? '720p' : '480p'
  }
  return raw === '1080p' ? '1080p' : '720p'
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

    const wanModel = parseWanModel(req.body?.wanModel)

    const job = await adultVideoBatchService.createJob({
      folderPath,
      outputFolderPath,
      prefixPrompt,
      videosPerImage: parseVideosPerImage(req.body?.videosPerImage),
      wanModel,
      duration: parseDurationForModel(req.body?.duration, wanModel),
      resolution: parseResolutionForModel(req.body?.resolution, wanModel),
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

/** 단일 이미지 → Wan Spicy I2V → 성공 시 본문으로 mp4 바이너리, 실패 시 JSON. */
liveherRouter.post(
  '/adult-video-single/run',
  upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'lastImage', maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      await adultVideoBatchService.ensurePoseConfig(ADULT_VIDEO_PROMPTS_PATH)
      const grouped = req.files as
        | Record<string, Express.Multer.File[]>
        | undefined
      const file = grouped?.image?.[0]
      const lastFile = grouped?.lastImage?.[0]
      if (!file?.buffer) {
        res
          .status(400)
          .json({ success: false, error: 'image multipart field required' })
        return
      }
      const poseName = String(req.body?.poseName ?? '').trim()
      if (!poseName) {
        res.status(400).json({ success: false, error: 'poseName is required' })
        return
      }
      const known = new Set(adultVideoBatchService.getPoseNames())
      if (!known.has(poseName)) {
        res
          .status(400)
          .json({ success: false, error: `unknown pose: ${poseName}` })
        return
      }
      const prefixPrompt = String(req.body?.prefixPrompt ?? '').trim()
      if (!prefixPrompt) {
        res.status(400).json({ success: false, error: 'prefixPrompt is required' })
        return
      }

      const useSeedance = isSeedanceSingleModel(req.body?.wanModel)
      const durationRaw =
        typeof req.body?.duration === 'string'
          ? parseInt(req.body.duration, 10)
          : Number(req.body?.duration)
      const lastRaw = req.body?.useLastFrame
      const useLastFrame = !(
        lastRaw === false ||
        lastRaw === 'false' ||
        lastRaw === '0' ||
        lastRaw === 'off'
      )

      let buffer: Buffer
      let seed: number
      if (useSeedance) {
        const negRaw = req.body?.useNegativePrompt
        const useNegativePrompt =
          negRaw === true ||
          negRaw === 'true' ||
          negRaw === '1' ||
          negRaw === 'on'
        const out = await adultVideoBatchService.runSingleSeedanceUploaded({
          imageBuffer: file.buffer,
          originalName: file.originalname || 'image.png',
          mimeHint: file.mimetype ?? '',
          poseName,
          prefixPrompt,
          duration: durationRaw,
          useLastFrame,
          useNegativePrompt,
          ratio: parseSeedanceRatio(req.body?.seedanceRatio),
        })
        buffer = out.buffer
        seed = out.seed
      } else {
        const wanModel = parseWanModel(req.body?.wanModel)
        const duration = parseDurationForModel(req.body?.duration, wanModel)
        const resolutionStr = parseResolutionForModel(
          req.body?.resolution,
          wanModel,
        )
        const resolution =
          wanModel === 'wan27'
            ? resolutionStr === '1080p'
              ? ('1080p' as const)
              : ('720p' as const)
            : resolutionStr === '720p'
              ? ('720p' as const)
              : ('480p' as const)

        const lastSource = String(req.body?.lastFrameSource ?? 'same')
          .trim()
          .toLowerCase()
        const lastIsCustom = lastSource === 'custom'
        if (wanModel === 'wan22' && useLastFrame && lastIsCustom && !lastFile?.buffer) {
          res.status(400).json({
            success: false,
            error: 'lastImage multipart field required when lastFrameSource=custom',
          })
          return
        }
        const out = await adultVideoBatchService.runSingleUploaded({
          imageBuffer: file.buffer,
          originalName: file.originalname || 'image.png',
          mimeHint: file.mimetype ?? '',
          poseName,
          prefixPrompt,
          wanModel,
          duration,
          resolution,
          useLastFrame: wanModel === 'wan22' ? useLastFrame : false,
          lastFrameBuffer:
            wanModel === 'wan22' && useLastFrame && lastIsCustom
              ? lastFile?.buffer
              : undefined,
          lastFrameOriginalName: lastFile?.originalname,
          lastFrameMimeHint: lastFile?.mimetype ?? '',
        })
        buffer = out.buffer
        seed = out.seed
      }

      res.setHeader('Content-Type', 'video/mp4')
      res.setHeader('X-Adult-Video-Seed', String(seed))
      const safePose = poseName.replace(/[^a-zA-Z0-9가-힣_-]/g, '_')
      res.setHeader(
        'Content-Disposition',
        `inline; filename*=UTF-8''${encodeURIComponent(`adult-single-${safePose}.mp4`)}`,
      )
      res.send(buffer)
    } catch (e) {
      res.status(500).json({
        success: false,
        error: e instanceof Error ? e.message : 'run failed',
      })
    }
  },
)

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

function parseMultipartString(
  body: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const raw = body?.[key]
  const s = typeof raw === 'string' ? raw.trim() : ''
  return s !== '' ? s : undefined
}

function multerFileSlot(
  files: Record<string, Express.Multer.File[]> | undefined,
  name: string,
): Express.Multer.File | undefined {
  return files?.[name]?.[0]
}

/**
 * OpenAI 키 설정 여부와 `GET /v1/models`(짧은 타임아웃) 성공 여부로 연결 상태만 확인함.
 * `?probe=0` 이면 네트워크 호출 없이 키·base URL 만 확인.
 * `?timeoutMs=8000` 으로 프로브 타임아웃 조정 가능(500~30000).
 */
liveherRouter.get('/openai/health', async (req, res) => {
  const skipProbe =
    req.query.probe === '0' ||
    req.query.probe === 'false' ||
    req.query.skipNetwork === '1'

  let apiKey = ''
  let baseUrl = ''
  try {
    apiKey = getOpenAiApiKey()
    baseUrl = getOpenAiBaseUrl()
  } catch (e) {
    res.status(503).json({
      success: false,
      configured: false,
      baseUrl: getOpenAiBaseUrl(),
      error: e instanceof Error ? e.message : 'OPENAI_API_KEY is not configured',
      hint:
        '백엔드 .env 에 OPENAI_API_KEY 를 설정하세요. 이미지 생성은 수 분 걸릴 수 있으며, 프로브는 /v1/models 만 호출합니다.',
    })
    return
  }

  if (skipProbe) {
    res.json({
      success: true,
      configured: true,
      baseUrl,
      networkProbe: null,
      hint: '네트워크 검사를 하려면 이 URL 에서 probe 쿼리를 빼거나 probe=1 을 사용하세요.',
    })
    return
  }

  const rawTimeout = Number.parseInt(String(req.query.timeoutMs ?? ''), 10)
  const timeoutMs = Number.isFinite(rawTimeout) ? rawTimeout : undefined

  const probe = await probeOpenAiModels({ apiKey, baseUrl, timeoutMs })
  res.json({
    success: true,
    configured: true,
    baseUrl,
    networkProbe: probe,
    hint:
      probe.ok
        ? 'OpenAI API 가 응답했습니다. 이미지 작업 한 번이 수 분 넘길 수 있으며, 타임아웃은 서버 환경 변수 OPENAI_IMAGE_TIMEOUT_MS(기본 15분)로 늘릴 수 있습니다.'
        : '프로브 실패 시 키·조직 검증·방화벽·프록시(OPENAI_BASE_URL)를 확인하세요.',
  })
})

/** gpt-image-2 요청 시 클라이언트가 `size` 를 안 보내면 사용. 문서 권장 세로 비율 예: 1024x1536 */
const GPT_IMAGE_2_DEFAULT_SIZE = '1024x1536'

/**
 * GPT Image (`gpt-image-2`) — 참조 없으면 `/v1/images/generations`,
 * 참조 1~2장(먼저 `image_first`, 다음 `image_second`)이면 `/v1/images/edits`.
 */
liveherRouter.post(
  '/openai/gpt-image-2',
  upload.fields([
    { name: 'image_first', maxCount: 1 },
    { name: 'image_second', maxCount: 1 },
  ]),
  async (req, res) => {
    let apiKey: string
    let baseUrl: string
    try {
      apiKey = getOpenAiApiKey()
      baseUrl = getOpenAiBaseUrl()
    } catch (e) {
      res.status(503).json({
        success: false,
        error: e instanceof Error ? e.message : 'OPENAI_API_KEY is not configured',
      })
      return
    }

    const imageRequestTimeoutMs = getOpenAiImageRequestTimeoutMs()

    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : ''
    if (!prompt) {
      res.status(400).json({
        success: false,
        error: 'prompt is required (multipart field prompt)',
      })
      return
    }

    const fc = req.files as Record<string, Express.Multer.File[]> | undefined
    const first = multerFileSlot(fc, 'image_first')
    const second = multerFileSlot(fc, 'image_second')

    if (second && !first) {
      res.status(400).json({
        success: false,
        error: 'image_first is required when image_second is uploaded',
      })
      return
    }

    const sizeRaw = parseMultipartString(req.body as Record<string, unknown>, 'size')
    const size = sizeRaw || GPT_IMAGE_2_DEFAULT_SIZE
    const quality = parseMultipartString(req.body as Record<string, unknown>, 'quality')
    const outFmtRaw = parseMultipartString(req.body as Record<string, unknown>, 'output_format')
    const outputFormat =
      outFmtRaw === 'png' || outFmtRaw === 'jpeg' || outFmtRaw === 'webp'
        ? outFmtRaw
        : undefined

    let nParsed = Number.parseInt(String(req.body?.n ?? ''), 10)
    if (!Number.isFinite(nParsed)) nParsed = 1
    const n = Math.min(Math.max(nParsed, 1), 10)

    try {
      if (!first?.buffer?.length && !second) {
        const { images } = await generateGptImage2({
          apiKey,
          baseUrl,
          prompt,
          n,
          size,
          timeoutMs: imageRequestTimeoutMs,
          ...(quality ? { quality } : {}),
          ...(outputFormat ? { outputFormat } : {}),
        })
        res.json({
          success: true,
          size,
          images: images.map((row) => ({
            b64_json: row.b64_json,
            ...(row.revised_prompt ? { revised_prompt: row.revised_prompt } : {}),
          })),
          ...(outputFormat ? { output_format: outputFormat } : {}),
        })
        return
      }

      const imageParts = [
        {
          buffer: first!.buffer,
          filename:
            first!.originalname?.replace(/[^\w.-]+/g, '_').slice(0, 200) ||
            'image_first.png',
          mime: first!.mimetype || 'image/png',
        },
      ]

      if (second?.buffer?.length) {
        imageParts.push({
          buffer: second.buffer,
          filename:
            second.originalname?.replace(/[^\w.-]+/g, '_').slice(0, 200) ||
            'image_second.png',
          mime: second.mimetype || 'image/png',
        })
      }

      const { images } = await editGptImage2({
        apiKey,
        baseUrl,
        prompt,
        imageParts,
        n,
        size,
        timeoutMs: imageRequestTimeoutMs,
        ...(quality ? { quality } : {}),
        ...(outputFormat ? { outputFormat } : {}),
      })
      res.json({
        success: true,
        size,
        images: images.map((row) => ({
          b64_json: row.b64_json,
          ...(row.revised_prompt ? { revised_prompt: row.revised_prompt } : {}),
        })),
        ...(outputFormat ? { output_format: outputFormat } : {}),
      })
    } catch (e) {
      if (e instanceof OpenAiImagesRequestError) {
        res.status(e.status >= 400 && e.status < 600 ? e.status : 502).json({
          success: false,
          error: e.message,
          openai: e.payload,
        })
        return
      }
      const msg = e instanceof Error ? e.message : 'openai gpt-image-2 failed'
      res.status(500).json({ success: false, error: msg })
    }
  },
)

liveherRouter.post(
  '/seedream/multi-ref',
  upload.fields([
    { name: 'image_first', maxCount: 1 },
    { name: 'image_second', maxCount: 1 },
    { name: 'image_third', maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      const apiKey = getArkApiKey()
      if (!apiKey) {
        res.status(503).json({ error: 'ARK_API_KEY is not configured' })
        return
      }

      const prompt =
        typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : ''
      if (!prompt) {
        res.status(400).json({ error: 'prompt is required' })
        return
      }

      const grouped = req.files as
        | Record<string, Express.Multer.File[]>
        | undefined
      const first = grouped?.image_first?.[0]
      const second = grouped?.image_second?.[0]
      const third = grouped?.image_third?.[0]

      if (second && !first) {
        res.status(400).json({
          error: '두 번째 이미지만 올릴 수 없습니다. 첫 번째를 먼저 선택하세요.',
        })
        return
      }
      if (third && (!first || !second)) {
        res.status(400).json({
          error:
            '세 번째 이미지를 쓰려면 첫 번째·두 번째 이미지를 모두 선택하세요.',
        })
        return
      }

      const images: string[] = []
      const pushData = (f: Express.Multer.File) => {
        const mime = f.mimetype || 'application/octet-stream'
        images.push(`data:${mime};base64,${f.buffer.toString('base64')}`)
      }
      if (first) pushData(first)
      if (second) pushData(second)
      if (third) pushData(third)

      const urlBlob =
        typeof req.body?.imageUrls === 'string' ? req.body.imageUrls : ''
      for (const line of urlBlob
        .split(/[\n\r,]+/)
        .map((s: string) => s.trim())
        .filter(Boolean)) {
        if (images.length >= 3) break
        images.push(line)
      }

      if (images.length < 1) {
        res.status(400).json({
          error:
            '참조 이미지 1–3장: image_first / image_second / image_third 및 imageUrls 중 최소 1개',
        })
        return
      }
      if (images.length > 3) {
        res.status(400).json({ error: 'At most 3 reference images allowed' })
        return
      }

      const nRaw =
        typeof req.body?.n === 'string'
          ? parseInt(req.body.n, 10)
          : Number(req.body?.n)
      const n = Number.isFinite(nRaw)
        ? Math.max(1, Math.min(6, Math.floor(nRaw)))
        : 1

      const sizeRaw =
        typeof req.body?.size === 'string' ? req.body.size.trim() : ''
      const size = sizeRaw || SEEDREAM_45_SIZE_4K_9_16

      const watermark =
        req.body?.watermark === 'true' || req.body?.watermark === true

      const apiBase = getBytePlusApiBase()
      const model = getSeedreamApiModel()

      const { imageUrls, taskId } = await generateSeedreamMultiRefImage({
        apiBase,
        apiKey,
        model,
        referenceImageUrls: images,
        prompt,
        size,
        watermark,
        n,
      })

      res.json({
        imageUrls,
        imageUrl: imageUrls[0],
        requestId: taskId,
        n,
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'seedream multi-ref failed'
      res.status(500).json({ error: msg })
    }
  },
)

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
    const loraDatasetDir = String(req.body?.loraDatasetDir ?? '').trim()
    if (!loraDatasetDir) {
      res.status(400).json({ error: 'loraDatasetDir is required' })
      return
    }
    const job = await faceSwapBatchService.createJob({
      inputDir,
      outputDir,
      loraDatasetDir,
      soft: Boolean(req.body?.soft),
      chunkSize:
        req.body?.chunkSize !== undefined
          ? Number(req.body.chunkSize)
          : undefined,
      seedsPerImage:
        req.body?.seedsPerImage !== undefined
          ? Number(req.body.seedsPerImage)
          : undefined,
      saveMaskedImages: req.body?.saveMaskedImages !== false,
      seedreamPrompt:
        typeof req.body?.seedreamPrompt === 'string'
          ? req.body.seedreamPrompt
          : undefined,
      seedreamPromptPrefix:
        typeof req.body?.seedreamPromptPrefix === 'string'
          ? req.body.seedreamPromptPrefix
          : undefined,
      seedreamPromptSuffix:
        typeof req.body?.seedreamPromptSuffix === 'string'
          ? req.body.seedreamPromptSuffix
          : undefined,
      seedreamSize:
        typeof req.body?.seedreamSize === 'string'
          ? req.body.seedreamSize
          : undefined,
      seedreamWatermark:
        typeof req.body?.seedreamWatermark === 'boolean'
          ? req.body.seedreamWatermark
          : undefined,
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

/** Comfy + Moody V2 단일 실행 (레거시). 배치는 SeeDream `face-swap-batch`. */
liveherRouter.post(
  '/faceswap/legacy/run',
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
        // 순서: DEFAULT → characterPrefix → extraPrefix → prev.workflow.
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
