/**
 * SeeDream 데이터셋 각도 키(`dataset-angle-prompts.json`) → 로라 제작용 이미지셋 하위 폴더.
 * Face Swap 배치가 기대하는 `front` / `side` / `back` 과 동일한 트리.
 */
export type DatasetAngleSubfolder = 'front' | 'side' | 'back'

export function datasetAngleKeyToSubfolder(angleKey: string): DatasetAngleSubfolder {
  const k = angleKey.trim().toLowerCase()
  if (k.includes('turningback')) return 'back'
  if (k.startsWith('side')) return 'side'
  if (k.startsWith('back')) return 'back'
  return 'front'
}
