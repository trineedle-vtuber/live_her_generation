/** Positive prompt prefix injected / enforced for Moody inpaint face workflow (node 500 slot). */
export const DEFAULT_FACE_SWAP_PREFIX =
  '韩风冷色调网红美白滤镜，日本萝莉脸，极致冷白皮，白嫩幼，overexposure，通体雪白，细腻毛孔与真实绒毛清晰可见。高清现实主义风格，细节丰富，动态光影，8K超清。'

/** Moody workflow node IDs (lite graph) — patch targets after conversion */
export const MOODY_NODE_IDS = {
  loadImage: '492',
  additionalPromptPrefix: '500',
  saveImageMain: '9',
  /**
   * `Power Lora Loader (rgthree)` 노드. UI 에서 사용자가 고른 LoRA 목록으로
   * 이 노드의 `lora_1`/`lora_2`/… 슬롯을 통째로 교체한다.
   */
  powerLoraLoader: '446',
} as const
