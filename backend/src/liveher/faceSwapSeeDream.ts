import { existsSync } from 'fs'
import { extname, join } from 'path'
import { readdir, readFile } from 'fs/promises'

/** 기본 본문 프롬프트 (SeeDream 4.5 이중 이미지용). 접두·접미 없이 단독으로도 사용.
 *  프론트 기본값은 `frontend/src/liveher/faceSwapDefaults.ts` 와 동일 문자열을 유지할 것. */
export const FACE_SWAP_SEEDREAM_PROMPT =
  'Synthesize the face of the person from first image into the transparent face area of second image, accurately reflecting their facial features and expression. The synthesized face should blend naturally with the overall lighting, skin tone, pose, and background of second image The goal is to generate a realistic image as if the person were posing in that place from the beginning. Keep the face details, hair, and skin texture consistent with the original image while applying natural depth and lighting.'

/** BytePlus Seedream-4-5 권장 표: 4K 9:16 (`size` 픽셀 문자열). */
export const FACE_SWAP_SEEDREAM_SIZE = '3040x5504'

/** Ark 이미지 생성 API: 워터마크 끔. */
export const FACE_SWAP_SEEDREAM_WATERMARK = false

/**
 * 최종 `prompt` 문자열: 비어 있지 않은 조각만 이중 줄바꿈으로 이어 붙임.
 */
export function composeFaceSwapSeeDreamPrompt(parts: {
  prefix?: string
  core: string
  suffix?: string
}): string {
  const chunks = [
    parts.prefix?.trim(),
    parts.core.trim(),
    parts.suffix?.trim(),
  ].filter((s): s is string => Boolean(s && s.length > 0))
  return chunks.join('\n\n')
}

export type LoraAngleSubdir = 'front' | 'side' | 'back'

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp'])

const BACK_POSES = new Set(['doggy', 'reversecowgirl'])
const SIDE_POSES = new Set(['oral'])

/**
 * 배치 그룹명(입력 폴더명) → 로라 제작용 이미지셋 하위 폴더.
 * 대소문자 무시. `_flat` 은 front.
 */
export function poseGroupToLoraSubdir(groupName: string): LoraAngleSubdir {
  if (groupName === '_flat') return 'front'
  const key = groupName.trim().toLowerCase()
  if (BACK_POSES.has(key)) return 'back'
  if (SIDE_POSES.has(key)) return 'side'
  return 'front'
}

function bufferToDataUrl(buf: Buffer, mime: string): string {
  return `data:${mime};base64,${buf.toString('base64')}`
}

function guessMime(path: string): string {
  const e = extname(path).toLowerCase()
  if (e === '.png') return 'image/png'
  if (e === '.jpg' || e === '.jpeg') return 'image/jpeg'
  if (e === '.webp') return 'image/webp'
  if (e === '.bmp') return 'image/bmp'
  return 'image/png'
}

/**
 * `<loraDatasetDir>/<subdir>/` 에서 허용 확장자 이미지 파일명만 모아 **정렬**해 반환.
 */
export async function listLoraReferenceFilenames(
  loraDatasetDir: string,
  subdir: LoraAngleSubdir,
): Promise<string[]> {
  const dirPath = join(loraDatasetDir, subdir)
  if (!existsSync(dirPath)) {
    throw new Error(`로라 제작용 각도 폴더가 없습니다: ${dirPath}`)
  }
  const entries = await readdir(dirPath)
  return entries
    .filter((f) => IMAGE_EXTS.has(extname(f).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
}

/**
 * 정렬된 목록에서 무작위 파일 하나를 골라 data URL 로 읽음 (Face Swap 호출마다 호출해 다양성 확보).
 */
export async function loadRandomLoraReferenceDataUrl(
  loraDatasetDir: string,
  subdir: LoraAngleSubdir,
  filenames: readonly string[],
): Promise<string> {
  if (filenames.length === 0) {
    const dirPath = join(loraDatasetDir, subdir)
    throw new Error(`로라 제작용 각도 폴더에 이미지가 없습니다: ${dirPath}`)
  }
  const pick = filenames[Math.floor(Math.random() * filenames.length)]!
  return loadLoraReferenceDataUrlForFile(loraDatasetDir, subdir, pick)
}

/**
 * `<loraDatasetDir>/<subdir>/<filename>` 한 장만 data URL 로 읽음 (`filename` 은 베이스명만).
 */
export async function loadLoraReferenceDataUrlForFile(
  loraDatasetDir: string,
  subdir: LoraAngleSubdir,
  filename: string,
): Promise<string> {
  const base = filename.replace(/[/\\]/g, '')
  if (base !== filename || base === '' || base === '.' || base === '..') {
    throw new Error(`유효하지 않은 참조 파일명: ${filename}`)
  }
  const dirPath = join(loraDatasetDir, subdir)
  const fullPath = join(dirPath, base)
  const buf = await readFile(fullPath)
  return bufferToDataUrl(buf, guessMime(base))
}

/** 정렬 목록을 한 번 구한 뒤, 그중 무작위 한 파일을 읽음 (단일 호출용). */
export async function loadLoraReferenceDataUrl(
  loraDatasetDir: string,
  subdir: LoraAngleSubdir,
): Promise<string> {
  const files = await listLoraReferenceFilenames(loraDatasetDir, subdir)
  return loadRandomLoraReferenceDataUrl(loraDatasetDir, subdir, files)
}

export function maskBufferToDataUrlPng(buf: Buffer): string {
  return bufferToDataUrl(buf, 'image/png')
}
