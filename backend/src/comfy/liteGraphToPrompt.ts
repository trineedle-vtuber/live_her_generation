import type { ComfyWorkflow } from './comfyService.js'

/** Lite-graph workflow format (ComfyUI Save UI JSON). */
export type LiteLinkTuple = [
  linkId: number,
  fromNode: number,
  fromSlot: number,
  toNode: number,
  toSlot: number,
  type: string,
]

export type LiteInput = {
  name: string
  type?: string
  link?: number | null
  widget?: { name: string }
}

export type LiteNode = {
  id: number
  type: string
  mode?: number
  inputs?: LiteInput[]
  widgets_values?: unknown[]
}

export type LiteGraphFile = {
  nodes: LiteNode[]
  links: LiteLinkTuple[]
}

type ObjectInfoDef = {
  input?: {
    required?: Record<string, unknown>
    optional?: Record<string, unknown>
  }
}

function widgetKeysFromDef(def: ObjectInfoDef): string[] {
  const req =
    def.input?.required && typeof def.input.required === 'object'
      ? Object.keys(def.input.required)
      : []
  const opt =
    def.input?.optional && typeof def.input.optional === 'object'
      ? Object.keys(def.input.optional)
      : []
  return [...req, ...opt]
}

function inputsFromWidgetsOnly(
  node: LiteNode,
  objectInfo: Record<string, unknown>,
): Record<string, unknown> {
  const def = objectInfo[node.type] as ObjectInfoDef | undefined
  const keys = def ? widgetKeysFromDef(def) : []
  const wvals = node.widgets_values ?? []
  const inputs: Record<string, unknown> = {}
  keys.forEach((k, i) => {
    if (wvals[i] !== undefined) inputs[k] = wvals[i]
  })
  return inputs
}

function buildLinkMap(links: LiteLinkTuple[]): Map<
  number,
  { from: number; fromSlot: number }
> {
  const m = new Map<number, { from: number; fromSlot: number }>()
  for (const L of links) {
    const linkId = L[0]
    const fromNode = L[1]
    const fromSlot = L[2]
    m.set(linkId, { from: fromNode, fromSlot })
  }
  return m
}

const SKIP_TYPES = new Set(['Note', 'MarkdownNote'])

/**
 * Convert lite-graph UI workflow + Comfy `/object_info` into API `/prompt` body.
 * Skips bypassed nodes (`mode === 4`).
 */
export function liteGraphToApiPrompt(
  graph: LiteGraphFile,
  objectInfo: Record<string, unknown>,
): ComfyWorkflow {
  const linkMap = buildLinkMap(graph.links)
  const prompt: ComfyWorkflow = {}

  for (const node of graph.nodes) {
    if (SKIP_TYPES.has(node.type)) continue
    if (node.mode === 4) continue

    const idStr = String(node.id)
    const wvals = node.widgets_values ?? []

    let inputs: Record<string, unknown>

    if ((node.inputs?.length ?? 0) === 0) {
      inputs = inputsFromWidgetsOnly(node, objectInfo)
    } else {
      inputs = {}
      let wi = 0
      for (const inp of node.inputs ?? []) {
        if (inp.link != null && inp.link !== undefined) {
          const src = linkMap.get(inp.link)
          if (src) {
            inputs[inp.name] = [String(src.from), src.fromSlot]
          }
          continue
        }
        if (inp.widget?.name) {
          if (wvals[wi] !== undefined) {
            inputs[inp.widget.name] = wvals[wi]
          }
          wi++
        }
      }
    }

    prompt[idStr] = {
      class_type: node.type,
      inputs,
    }
  }

  return prompt
}
