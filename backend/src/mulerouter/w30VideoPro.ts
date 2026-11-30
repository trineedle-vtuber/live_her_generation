import { PROMPT_EXTEND, W30_VIDEO_PRO_PATH } from './constants.js'
import { mulerouterPostJson } from './client.js'
import { resolveVideoTaskAfterCreate } from './poll.js'
import { resolveSeedOptional } from './seed.js'
import type { VideoGenerationResult } from './wan22I2vSpicy.js'

export type W30VideoProParams = {
  /** first frame: https URL, data URI, 또는 bare Base64 */
  image: string
  prompt: string
  duration: number
  /** UI 는 720p/1080p 만 넘김. w3.0-video-pro 는 1080p/2k/4k 만 지원 → 매핑. */
  resolution: string
  seed?: number | null
}

/** w3.0-video-pro 는 1080p/2k/4k 만 허용. 그 외(720p 등)는 1080p 로 보정. */
function resolveResolution(resolution: string): '1080p' | '2k' | '4k' {
  const r = resolution.trim().toLowerCase()
  if (r === '2k' || r === '4k' || r === '1080p') return r
  return '1080p'
}

export async function generateW30VideoProI2v(
  params: W30VideoProParams,
): Promise<VideoGenerationResult> {
  const resolvedSeed = resolveSeedOptional(params.seed ?? undefined)

  const body: Record<string, unknown> = {
    prompt: params.prompt,
    first_frame: params.image,
    resolution: resolveResolution(params.resolution),
    ratio: 'adaptive',
    duration: Math.round(params.duration),
    prompt_extend: PROMPT_EXTEND,
    seed: resolvedSeed,
  }

  const { status, data } = await mulerouterPostJson(W30_VIDEO_PRO_PATH, body)
  const { videoUrls, taskId } = await resolveVideoTaskAfterCreate(
    W30_VIDEO_PRO_PATH,
    status,
    data,
  )

  return {
    videoUrls,
    requestId: taskId,
    seed: resolvedSeed,
  }
}

export type W30ReferenceRatio =
  | '16:9'
  | '4:3'
  | '1:1'
  | '3:4'
  | '9:16'
  | 'adaptive'

export type W30ReferenceResolution = '1080p' | '2k' | '4k'

export type W30VideoReferenceParams = {
  prompt: string
  /** 첨부 순서 = 프롬프트의 Image 1, Image 2, … (최대 10). data URI 또는 URL. */
  referenceImages?: string[]
  /** URL만. 순서 = Video 1, Video 2, … (최대 5). */
  referenceVideos?: string[]
  /** URL만. 순서 = Audio 1, Audio 2, … (최대 5). */
  referenceAudios?: string[]
  resolution?: W30ReferenceResolution
  ratio?: W30ReferenceRatio
  /** 2–30, 또는 -1(스마트 길이). */
  duration?: number
  /** 기본 true. */
  audio?: boolean
  /** 기본 true. false면 프롬프트 문장을 그대로 사용. */
  promptExtend?: boolean
  seed?: number | null
}

const REFERENCE_RATIOS = new Set<W30ReferenceRatio>([
  '16:9',
  '4:3',
  '1:1',
  '3:4',
  '9:16',
  'adaptive',
])

function cleanList(values: string[] | undefined, max: number): string[] {
  return (values ?? [])
    .map((v) => v.trim())
    .filter(Boolean)
    .slice(0, max)
}

/**
 * 같은 `w3.0-video-pro` 엔드포인트의 reference 모드.
 * first_frame / last_frame 은 넣지 않습니다.
 */
export async function generateW30VideoReference(
  params: W30VideoReferenceParams,
): Promise<VideoGenerationResult> {
  const referenceImages = cleanList(params.referenceImages, 10)
  const referenceVideos = cleanList(params.referenceVideos, 5)
  const referenceAudios = cleanList(params.referenceAudios, 5)
  if (
    referenceImages.length + referenceVideos.length + referenceAudios.length ===
    0
  ) {
    throw new Error(
      '레퍼런스 이미지, 비디오, 오디오 중 하나 이상을 넣어야 합니다.',
    )
  }

  const resolution = params.resolution ?? '1080p'
  const ratio = params.ratio && REFERENCE_RATIOS.has(params.ratio)
    ? params.ratio
    : 'adaptive'
  const durationRaw = params.duration
  const duration =
    durationRaw === -1
      ? -1
      : Number.isFinite(durationRaw)
        ? Math.max(2, Math.min(30, Math.round(durationRaw as number)))
        : 5
  const resolvedSeed = resolveSeedOptional(params.seed ?? undefined)

  const body: Record<string, unknown> = {
    prompt: params.prompt,
    resolution,
    ratio,
    duration,
    audio: params.audio !== false,
    prompt_extend: params.promptExtend !== false,
    seed: resolvedSeed,
  }
  if (referenceImages.length > 0) body.reference_images = referenceImages
  if (referenceVideos.length > 0) body.reference_videos = referenceVideos
  if (referenceAudios.length > 0) body.reference_audios = referenceAudios

  const { status, data } = await mulerouterPostJson(W30_VIDEO_PRO_PATH, body)
  const { videoUrls, taskId } = await resolveVideoTaskAfterCreate(
    W30_VIDEO_PRO_PATH,
    status,
    data,
  )

  return {
    videoUrls,
    requestId: taskId,
    seed: resolvedSeed,
  }
}
