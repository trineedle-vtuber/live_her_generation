import type { ResolvedSpotPaths } from '../api/liveherWorkspaceClient'

/**
 * 각 탭이 결과 파일을 넣을 기준 폴더를 고릅니다 (스팟 아래 한글 카테고리).
 * 구조 샘플: `liveher test 2/<spot>/감정별 이미지`, `레퍼런스 성인용 이미지`, …
 *
 * - 카테고리 폴더 **이름**을 바꾸려면 백엔드 `backend/src/liveher/folderLayout.ts` 의 `SPOT_CATEGORY_FOLDERS`
 *   와 여기 `PANEL_CATEGORY` 를 같이 맞추세요.
 * - 같은 카테고리 안에서만 하위 폴더를 더 두고 싶으면 `SAVE_PANEL_EXTRA_SEGMENTS` 만 수정하면 됩니다.
 */

export type SavePanelKey =
  | 'zitBase'
  | 'dataset'
  | 'adultRef'
  | 'faceSwap'
  | 'qwenEdit'
  | 'video'
  | 'adultVideoBatch'
  | 'generalVideoAuto'

/** 각 패널이 사용하는 스팟 하위 카테고리 (folderLayout 이름과 일치해야 함). */
export const PANEL_CATEGORY: Record<
  SavePanelKey,
  | 'emotionImages'
  | 'adultRefImages'
  | 'loraDataset'
  | 'imageAdult'
  | 'videoAdult'
  | 'generalVideo'
> = {
  zitBase: 'emotionImages',
  dataset: 'loraDataset',
  adultRef: 'adultRefImages',
  faceSwap: 'imageAdult',
  qwenEdit: 'imageAdult',
  video: 'videoAdult',
  adultVideoBatch: 'videoAdult',
  generalVideoAuto: 'generalVideo',
}

/**
 * `paths[PANEL_CATEGORY]` 아래에 추가로 붙는 경로 세그먼트 (포즈/각도 등은 패널 코드에서 별도 전달).
 */
export const SAVE_PANEL_EXTRA_SEGMENTS: Record<
  SavePanelKey,
  readonly string[]
> = {
  zitBase: [],
  dataset: [],
  adultRef: [],
  faceSwap: [],
  qwenEdit: ['QwenEdit'],
  video: [],
  adultVideoBatch: [],
  generalVideoAuto: [],
}

function joinUnderBase(base: string, extra: readonly string[]): string {
  const root = base.replace(/[/\\]+$/, '')
  if (extra.length === 0) return root
  return [root, ...extra].join('/')
}

/** 작업공간이 없을 때는 fallback(프리셋 outputFolder 또는 드라이브 루트)을 그대로 반환. */
export function saveFolderForPanel(
  paths: ResolvedSpotPaths | null,
  panel: SavePanelKey,
  fallbackAbsoluteFolder: string,
): string {
  const fb = fallbackAbsoluteFolder.trim()
  if (!paths) return fb

  const cat = PANEL_CATEGORY[panel]
  const categoryRoot = paths[cat]
  return joinUnderBase(categoryRoot, SAVE_PANEL_EXTRA_SEGMENTS[panel])
}
