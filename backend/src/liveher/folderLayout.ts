/**
 * 스팟 폴더 바로 아래 두는 표준 한글 카테고리 — `liveher test 2` 샘플 구조와 동일.
 *
 * 사용처:
 *  - 폴더 생성: `workspaceService.createSpotFolderStructure`
 *  - 탭 → 카테고리 매핑(프론트): `frontend/src/liveher/outputLayout.ts` `PANEL_CATEGORY`
 *  - 같은 카테고리 안에서 패널별 추가 하위 폴더는 `outputLayout.ts` `SAVE_PANEL_EXTRA_SEGMENTS` 만 수정.
 */
export const SPOT_CATEGORY_FOLDERS = [
  '감정별 이미지',
  '레퍼런스 성인용 이미지',
  '로라 제작용 이미지셋',
  '성인용 이미지',
  '성인용 영상',
  '일반 영상',
] as const

export type SpotCategoryFolder = (typeof SPOT_CATEGORY_FOLDERS)[number]

export const BANNER_FOLDER = '배너'
