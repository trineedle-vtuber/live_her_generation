/**
 * Face Swap 워크플로우의 Power Lora Loader 노드(446)에 주입되는 LoRA 한 항목.
 * 백엔드 `faceSwapLora.ts.FaceSwapLoraEntry` 와 1:1 동일.
 */
export interface FaceSwapLoraEntry {
  /** false 면 워크플로우에서 비활성. 기본 true. */
  on?: boolean
  /** ComfyUI 가 인식하는 LoRA 파일명 (e.g. `Instagram Influencer.safetensors`). */
  lora: string
  /** 0–2 사이 일반적, 음수 허용. */
  strength: number
}

export interface CharacterPreset {
  name: string
  createdAt?: string
  updatedAt?: string
  /** Prepended to ZIT prompts (base + adult reference). */
  characterPrefix?: string
  /** Prepended to each SeeDream dataset angle prompt (after JSON template). */
  seedreamExtraPrefix?: string
  /** Extra line appended when composing adult pose prompts. */
  adultPoseExtra?: string
  /** Sent as `extraPrefix` to Face Swap (before workflow prefix node merge). */
  faceSwapExtraPrefix?: string
  /**
   * Face Swap 시 Power Lora Loader 노드(446) 에 적용할 LoRA 목록.
   *  - `undefined` 또는 누락: 워크플로우 기본 LoRA 사용 (Instagram Influencer.safetensors).
   *  - `[]` 빈 배열: LoRA 완전 bypass (model/clip 그대로 통과).
   */
  faceSwapLoras?: FaceSwapLoraEntry[]
  /** Face Swap SeeDream 본문. 비우면 서버 기본 문장. */
  faceSwapSeedreamPrompt?: string
  /** SeeDream `prompt` 접두 (본문 앞, 빈 줄로 구분). */
  faceSwapSeedreamPromptPrefix?: string
  /** SeeDream `prompt` 접미 (본문 뒤). */
  faceSwapSeedreamPromptSuffix?: string
  /** 로컬 출력·로그 저장 기준 경로 (보통 PROJECT_DRIVE_ROOT / Google Drive 동기화 루트). */
  outputFolder?: string
  /** 생성된 이미지/영상 URL을 outputFolder 로 자동 다운로드해 저장. (auto-comfy 와 동일 패턴) */
  autoSaveToFolder?: boolean
}

export interface PresetSummary {
  name: string
  createdAt?: string
  updatedAt?: string
}

export type LiveHerPresetFields = Omit<
  CharacterPreset,
  'name' | 'createdAt' | 'updatedAt'
>
