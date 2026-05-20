import { readFile } from 'fs/promises'
import { join } from 'path'

export const ADULT_POSE_PROMPTS_PATH = join(
  process.cwd(),
  'data',
  'liveher',
  'adult-pose-prompts.json',
)

export type AdultPosePromptsFile = Record<string, { prompt?: string }>

export async function loadAdultPosePromptsFromDisk(
  filePath: string = ADULT_POSE_PROMPTS_PATH,
): Promise<AdultPosePromptsFile> {
  const raw = await readFile(filePath, 'utf-8')
  const parsed = JSON.parse(raw) as unknown
  if (typeof parsed !== 'object' || parsed === null) return {}
  return parsed as AdultPosePromptsFile
}

/**
 * `adult-pose-prompts.json` 에서 포즈 키에 해당하는 문장.
 * 폴더명이 `cowgirl` 이고 JSON 키가 `Oral` 인 경우처럼 대소문자만 다른 키는 매칭한다.
 */
export function resolvePosePromptSuffix(
  map: AdultPosePromptsFile,
  groupOrKey: string,
): string {
  const g = groupOrKey.trim()
  if (!g) return ''
  const direct = map[g]?.prompt
  if (typeof direct === 'string' && direct.trim() !== '') return direct.trim()
  const lower = g.toLowerCase()
  for (const k of Object.keys(map)) {
    if (k.toLowerCase() === lower) {
      const p = map[k]?.prompt
      if (typeof p === 'string' && p.trim() !== '') return p.trim()
    }
  }
  return ''
}
