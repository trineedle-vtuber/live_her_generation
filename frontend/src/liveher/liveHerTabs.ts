export type LiveHerTab =
  | 'zitBase'
  | 'seedream'
  | 'seedream45'
  | 'gptImage2'
  | 'wan26Image'
  | 'adultRef'
  | 'faceSwap'
  | 'generalVideoAuto'
  | 'adultVideoBatch'
  | 'adultVideoSingle'
  | 'seedanceFast'
  | 'edit'
  | 'video'
  | 'grok'

export const LIVEHER_TAB_LABELS: Record<LiveHerTab, string> = {
  zitBase: 'ZIT 기반',
  seedream: 'SeeDream 데이터셋',
  seedream45: 'SeeDream 4.5',
  gptImage2: 'GPT Image',
  wan26Image: 'Wan 2.6 I2I',
  adultRef: '성인 레퍼런스',
  faceSwap: 'Face Swap',
  generalVideoAuto: '일반 영상 자동화',
  adultVideoBatch: '성인용 영상 자동화',
  adultVideoSingle: '단일 성인 영상',
  seedanceFast: 'Seedance 2.0 Fast',
  edit: '편집 (레거시)',
  video: 'I2V 비디오 (레거시)',
  grok: 'Grok',
}
