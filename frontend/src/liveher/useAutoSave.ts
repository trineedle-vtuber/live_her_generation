import { useCallback, useState } from 'react'
import { liveherClient, type SaveMediaArgs } from '../api/liveherClient'

export interface SavedRecord {
  /** 입력 URL (cache-bust 제외) */
  url: string
  /** 디스크 저장 경로 (실패 시 undefined). */
  path?: string
  error?: string
  bytes?: number
}

export interface AutoSaveState {
  canSave: boolean
  active: boolean
  records: SavedRecord[]
  busy: boolean
  saveUrls: (
    items: Array<{ url: string; subfolder?: string; defaultBase?: string; fileName?: string }>,
  ) => Promise<SavedRecord[]>
  saveOne: (item: {
    url: string
    subfolder?: string
    defaultBase?: string
    fileName?: string
  }) => Promise<SavedRecord>
  reset: () => void
}

/**
 * `folderPath` — 해당 탭의 저장 기준 폴더(보통 `saveFolderForPanel` 결과).
 * `autoSaveEnabled` — 프리셋의 자동 저장 토글.
 */
export function useAutoSave(
  folderPath: string,
  autoSaveEnabled: boolean,
): AutoSaveState {
  const folder = folderPath.trim()
  const canSave = folder.length > 0
  const active = canSave && autoSaveEnabled

  const [records, setRecords] = useState<SavedRecord[]>([])
  const [busy, setBusy] = useState(false)

  const saveOne = useCallback<AutoSaveState['saveOne']>(
    async ({ url, subfolder, defaultBase, fileName }) => {
      if (!canSave) {
        const r: SavedRecord = { url, error: '저장 폴더 없음 (작업 공간 또는 프리셋 경로)' }
        return r
      }
      const args: SaveMediaArgs = {
        url,
        folderPath: folder,
        ...(subfolder ? { subfolder } : {}),
        ...(fileName ? { fileName } : {}),
        ...(defaultBase ? { defaultBase } : {}),
      }
      try {
        const res = await liveherClient.saveMedia(args)
        const rec: SavedRecord = { url, path: res.path, bytes: res.bytes }
        setRecords((prev) => [...prev, rec])
        return rec
      } catch (e) {
        const rec: SavedRecord = {
          url,
          error: e instanceof Error ? e.message : 'save failed',
        }
        setRecords((prev) => [...prev, rec])
        return rec
      }
    },
    [canSave, folder],
  )

  const saveUrls = useCallback<AutoSaveState['saveUrls']>(
    async (items) => {
      if (!canSave || items.length === 0) return []
      setBusy(true)
      try {
        const out: SavedRecord[] = []
        for (const item of items) {
          out.push(await saveOne(item))
        }
        return out
      } finally {
        setBusy(false)
      }
    },
    [canSave, saveOne],
  )

  const reset = useCallback(() => setRecords([]), [])

  return { canSave, active, records, busy, saveUrls, saveOne, reset }
}

export function timestampSlug(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
}
