import { mkdir, readdir, readFile, stat, writeFile } from 'fs/promises'
import { isAbsolute, join, resolve } from 'path'
import { getLiveHerDriveRoot } from '../config.js'
import {
  BANNER_FOLDER,
  SPOT_CATEGORY_FOLDERS,
} from './folderLayout.js'
import { DEFAULT_FACE_SWAP_PREFIX } from './constants.js'

export function sanitizeSegment(name: string): string {
  return (
    name
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .trim()
      .replace(/^\.+$/, '_') || '_'
  )
}

export function characterRoot(character: string): string {
  return join(getLiveHerDriveRoot(), sanitizeSegment(character))
}

export function spotPath(character: string, spot: string): string {
  return join(characterRoot(character), sanitizeSegment(spot))
}

export function bannerPath(character: string): string {
  return join(characterRoot(character), BANNER_FOLDER)
}

/** `<spot>/<카테고리>` 절대경로 */
export function spotCategoryPath(
  character: string,
  spot: string,
  category: (typeof SPOT_CATEGORY_FOLDERS)[number],
): string {
  return join(spotPath(character, spot), category)
}

export interface ResolvedSpotWorkspacePaths {
  root: string
  character: string
  spot: string
  characterPath: string
  bannerPath: string
  /** 스팟 루트 — 검증 대상 */
  spotPath: string
  presetName: string
  emotionImages: string
  /** ZIT 성인 레퍼런스(원본) 이미지 보관용 */
  adultRefImages: string
  /** SeeDream 데이터셋(로라 학습용) 이미지셋 보관용 */
  loraDataset: string
  /** Face Swap 결과 등 최종 성인용 이미지 */
  imageAdult: string
  /** 성인용 영상 자동화 결과 영상 */
  videoAdult: string
  generalVideo: string
}

export function resolveSpotWorkspacePaths(
  character: string,
  spot: string,
): ResolvedSpotWorkspacePaths {
  const c = sanitizeSegment(character)
  const s = sanitizeSegment(spot)
  const root = getLiveHerDriveRoot()
  const charP = join(root, c)
  const spotP = join(charP, s)
  const [
    emotionImages,
    adultRefImages,
    loraDataset,
    imageAdult,
    videoAdult,
    generalVideo,
  ] = SPOT_CATEGORY_FOLDERS
  return {
    root,
    character: c,
    spot: s,
    characterPath: charP,
    bannerPath: join(charP, BANNER_FOLDER),
    spotPath: spotP,
    presetName: `${c} ${s}`.trim(),
    emotionImages: join(spotP, emotionImages),
    adultRefImages: join(spotP, adultRefImages),
    loraDataset: join(spotP, loraDataset),
    imageAdult: join(spotP, imageAdult),
    videoAdult: join(spotP, videoAdult),
    generalVideo: join(spotP, generalVideo),
  }
}

export async function pathExists(p: string): Promise<boolean> {
  try {
    await stat(p)
    return true
  } catch {
    return false
  }
}

export async function listCharacters(): Promise<string[]> {
  const root = getLiveHerDriveRoot()
  if (!(await pathExists(root))) return []
  const entries = await readdir(root, { withFileTypes: true })
  const out: string[] = []
  for (const e of entries) {
    if (!e.isDirectory()) continue
    if (e.name.startsWith('.')) continue
    out.push(e.name)
  }
  return out.sort()
}

export async function listSpots(character: string): Promise<string[]> {
  const charRoot = characterRoot(character)
  if (!(await pathExists(charRoot))) return []
  const entries = await readdir(charRoot, { withFileTypes: true })
  const out: string[] = []
  for (const e of entries) {
    if (!e.isDirectory()) continue
    if (e.name === BANNER_FOLDER) continue
    out.push(e.name)
  }
  return out.sort()
}

export async function validateSpotWorkspace(
  character: string,
  spot: string,
): Promise<{
  ok: boolean
  paths?: ResolvedSpotWorkspacePaths
  error?: string
}> {
  const paths = resolveSpotWorkspacePaths(character, spot)
  if (!(await pathExists(paths.spotPath))) {
    return { ok: false, error: `Spot folder does not exist: ${paths.spotPath}` }
  }
  return { ok: true, paths }
}

function getPresetsDir(): string {
  return join(process.cwd(), 'presets')
}

function sanitizePresetFilename(name: string): string {
  return String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim()
}

export interface CreateSpotStructureResult {
  root: string
  created: string[]
  presetsCreated: string[]
}

/**
 * `<root>/<character>/배너` + 각 스팟 아래 네 개 카테고리 폴더만 생성 (추가 하위 폴더 없음).
 * 각 스팟마다 빈 프리셋(`${character} ${spot}.json`)이 없으면 생성.
 */
export async function createSpotFolderStructure(
  character: string,
  spots: string[],
): Promise<CreateSpotStructureResult> {
  const c = sanitizeSegment(character)
  if (!c || c === '_') throw new Error('Invalid character name')
  const list = spots.map(sanitizeSegment).filter((s) => s && s !== '_')
  if (list.length === 0) throw new Error('At least one spot name is required')

  const root = getLiveHerDriveRoot()
  const created: string[] = []
  const charRoot = join(root, c)

  await mkdir(join(charRoot, BANNER_FOLDER), { recursive: true })
  created.push(join(charRoot, BANNER_FOLDER))

  for (const spotName of list) {
    const sp = join(charRoot, spotName)
    for (const cat of SPOT_CATEGORY_FOLDERS) {
      const p = join(sp, cat)
      await mkdir(p, { recursive: true })
      created.push(p)
    }
  }

  const presetsDir = getPresetsDir()
  await mkdir(presetsDir, { recursive: true })

  const presetsCreated: string[] = []
  for (const spotName of list) {
    const presetName = `${c} ${spotName}`.trim()
    const fileName = `${sanitizePresetFilename(presetName)}.json`
    const filePath = join(presetsDir, fileName)
    try {
      await readFile(filePath, 'utf-8')
      // 기존 프리셋은 사용자 편집 보호 — 덮어쓰지 않음.
      continue
    } catch {
      /* missing */
    }
    const now = new Date().toISOString()
    // 신규 프리셋 기본값: Face Swap 워크플로 PREFIX 를 prefill — 사용자가 자유롭게 수정/삭제 가능.
    const preset = {
      name: presetName,
      createdAt: now,
      updatedAt: now,
      autoSaveToFolder: true,
      faceSwapExtraPrefix: DEFAULT_FACE_SWAP_PREFIX,
    }
    await writeFile(filePath, JSON.stringify(preset, null, 2), 'utf-8')
    presetsCreated.push(filePath)
  }

  return { root, created, presetsCreated }
}

export function resolveAgainstRoot(folderPath: string): string {
  return isAbsolute(folderPath)
    ? folderPath
    : resolve(getLiveHerDriveRoot(), folderPath)
}
