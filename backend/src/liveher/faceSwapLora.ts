import { MOODY_NODE_IDS } from './constants.js'

/**
 * 단일 LoRA 항목 — `Power Lora Loader (rgthree)` 노드의 `lora_N` 슬롯에
 * 1:1 매핑된다.
 */
export interface FaceSwapLoraEntry {
  /** false 면 워크플로우에서 비활성. 기본 true. */
  on?: boolean
  /** Comfy 가 인식하는 LoRA 파일명 (e.g. `Instagram Influencer.safetensors`). */
  lora: string
  /** 0–2 사이 일반적, 음수도 허용 (워크플로우에서 동일하게 통과). */
  strength: number
}

/**
 * `loras` 가 정의돼 있으면 (`undefined` 가 아니면) 워크플로우의 Power Lora
 * Loader 노드 inputs 의 `lora_N` 슬롯들을 사용자 입력으로 통째 교체한다.
 *
 *  - `loras === undefined` → V2 워크플로우의 기본 LoRA 설정을 그대로 사용.
 *  - `loras === []`        → 모든 LoRA 슬롯 제거 (model/clip 만 통과 = bypass).
 *  - 빈 문자열인 `lora` 항목은 자동으로 무시.
 *
 * `model`, `clip` 등 `[node, slot]` 연결은 항상 보존하고, 슬롯 키 이름만
 * (`lora_1`, `lora_2`, …) 다시 부여한다.
 */
export function applyFaceSwapLorasToPrompt(
  prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }>,
  loras: FaceSwapLoraEntry[] | undefined,
): { applied: boolean; count: number } {
  if (loras === undefined) return { applied: false, count: 0 }

  const node = prompt[MOODY_NODE_IDS.powerLoraLoader]
  if (!node?.inputs) return { applied: false, count: 0 }

  const oldInputs = node.inputs
  const next: Record<string, unknown> = {}

  if ('PowerLoraLoaderHeaderWidget' in oldInputs) {
    next.PowerLoraLoaderHeaderWidget = oldInputs.PowerLoraLoaderHeaderWidget
  }

  let n = 0
  for (const entry of loras) {
    if (!entry || typeof entry.lora !== 'string') continue
    const name = entry.lora.trim()
    if (!name) continue
    n += 1
    next[`lora_${n}`] = {
      on: entry.on !== false,
      lora: name,
      strength:
        typeof entry.strength === 'number' && Number.isFinite(entry.strength)
          ? entry.strength
          : 1.0,
    }
  }

  next['➕ Add Lora'] = ''

  // 모델/CLIP 연결은 마지막에 (rgthree UI 가 만들어내는 형태와 동일).
  if ('model' in oldInputs) next.model = oldInputs.model
  if ('clip' in oldInputs) next.clip = oldInputs.clip

  node.inputs = next
  return { applied: true, count: n }
}
