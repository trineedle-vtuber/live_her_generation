import type { ComfyService } from './comfyService.js'

/**
 * Pull the list of available LoRA filenames from a Comfy instance's `/object_info`.
 *
 * ComfyUI advertises lora names via `LoraLoader.input.required.lora_name[0]`
 * (an array of strings). When a custom node like `Power Lora Loader (rgthree)`
 * is installed it usually shares the same lora list under `lora_name` too, but
 * the canonical source is `LoraLoader`.
 */
export async function fetchLoraList(comfy: ComfyService): Promise<string[]> {
  const objectInfo = (await comfy.getObjectInfo()) as Record<string, unknown>
  const seen = new Set<string>()
  const out: string[] = []

  const collectFrom = (nodeKey: string): void => {
    const node = objectInfo?.[nodeKey] as
      | { input?: { required?: Record<string, unknown> } }
      | undefined
    const required = node?.input?.required
    if (!required) return
    const candidate = (required.lora_name ?? required.lora) as unknown
    if (!Array.isArray(candidate) || candidate.length === 0) return
    const list = candidate[0]
    if (!Array.isArray(list)) return
    for (const item of list) {
      if (typeof item !== 'string') continue
      if (seen.has(item)) continue
      seen.add(item)
      out.push(item)
    }
  }

  collectFrom('LoraLoader')
  collectFrom('LoraLoaderModelOnly')
  collectFrom('Power Lora Loader (rgthree)')

  return out
}
