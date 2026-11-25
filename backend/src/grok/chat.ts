import {
  getXaiApiKey,
  getXaiBaseUrl,
  getXaiGrokModelDefault,
} from '../config.js'

export type GrokChatRole = 'system' | 'user' | 'assistant'

export type GrokTextPart = {
  type: 'input_text'
  text: string
}

export type GrokImagePart = {
  type: 'input_image'
  image_url: string
  detail?: 'high' | 'low' | 'auto'
}

export type GrokFilePart = {
  type: 'input_file'
  file_id?: string
  file_url?: string
  filename?: string
}

export type GrokContentPart = GrokTextPart | GrokImagePart | GrokFilePart

export type GrokChatMessage = {
  role: GrokChatRole
  content: string | GrokContentPart[]
}

export type GrokChatResult = {
  reply: string
  model: string
  finishReason: string | null
}

type XaiChatCompletionResponse = {
  model?: string
  choices?: Array<{
    message?: { content?: string | null; role?: string }
    finish_reason?: string | null
  }>
  error?: { message?: string }
}

type XaiResponsesResponse = {
  id?: string
  model?: string
  output_text?: string
  output?: unknown
  error?: { message?: string }
}

export function messageHasImages(msg: GrokChatMessage): boolean {
  return (
    Array.isArray(msg.content) &&
    msg.content.some((p) => p.type === 'input_image')
  )
}

export function messageHasFiles(msg: GrokChatMessage): boolean {
  return (
    Array.isArray(msg.content) &&
    msg.content.some((p) => p.type === 'input_file')
  )
}

function messageNeedsResponsesApi(msg: GrokChatMessage): boolean {
  return messageHasImages(msg) || messageHasFiles(msg)
}

function textFromContent(content: GrokChatMessage['content']): string {
  if (typeof content === 'string') return content
  return content
    .filter((p): p is GrokTextPart => p.type === 'input_text')
    .map((p) => p.text)
    .join('\n')
}

function extractResponsesText(data: XaiResponsesResponse): string {
  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return data.output_text
  }
  const parts: string[] = []
  const walk = (node: unknown) => {
    if (!node) return
    if (typeof node === 'string') {
      if (node.trim()) parts.push(node)
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    if (typeof node === 'object') {
      const o = node as Record<string, unknown>
      if (typeof o.text === 'string' && o.text.trim()) parts.push(o.text)
      if (o.content !== undefined) walk(o.content)
      if (o.output !== undefined) walk(o.output)
    }
  }
  walk(data.output)
  return parts.join('\n').trim()
}

function toResponsesInput(messages: GrokChatMessage[]): unknown[] {
  return messages.map((m) => {
    if (typeof m.content === 'string') {
      return {
        role: m.role,
        content: [
          m.role === 'assistant'
            ? { type: 'output_text', text: m.content }
            : { type: 'input_text', text: m.content },
        ],
      }
    }
    const content = m.content.map((p) => {
      if (p.type === 'input_image') {
        return {
          type: 'input_image',
          image_url: p.image_url,
          detail: p.detail ?? 'high',
        }
      }
      if (p.type === 'input_file') {
        if (p.file_id) return { type: 'input_file', file_id: p.file_id }
        return { type: 'input_file', file_url: p.file_url }
      }
      if (m.role === 'assistant') {
        return { type: 'output_text', text: p.text }
      }
      return { type: 'input_text', text: p.text }
    })
    return { role: m.role, content }
  })
}

async function postGrokResponses(
  messages: GrokChatMessage[],
  resolvedModel: string,
): Promise<GrokChatResult> {
  const url = `${getXaiBaseUrl()}/responses`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getXaiApiKey()}`,
    },
    body: JSON.stringify({
      model: resolvedModel,
      input: toResponsesInput(messages),
      store: false,
    }),
  })

  const raw = await res.text()
  let data: XaiResponsesResponse
  try {
    data = raw ? (JSON.parse(raw) as XaiResponsesResponse) : {}
  } catch {
    throw new Error(`Invalid JSON from xAI (HTTP ${res.status})`)
  }

  if (!res.ok) {
    const snippet = raw.length > 400 ? `${raw.slice(0, 400)}…` : raw
    const msg =
      data.error?.message ?? (snippet.length > 0 ? snippet : `HTTP ${res.status}`)
    throw new Error(msg)
  }

  const reply = extractResponsesText(data)
  if (!reply) {
    throw new Error('No assistant message in xAI response')
  }

  return {
    reply,
    model: typeof data.model === 'string' ? data.model : resolvedModel,
    finishReason: null,
  }
}

export async function postGrokChat(
  messages: GrokChatMessage[],
  model?: string,
): Promise<GrokChatResult> {
  const resolvedModel = (model?.trim() || getXaiGrokModelDefault()).trim()

  if (messages.some(messageNeedsResponsesApi)) {
    return postGrokResponses(messages, resolvedModel)
  }

  const url = `${getXaiBaseUrl()}/chat/completions`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getXaiApiKey()}`,
    },
    body: JSON.stringify({
      model: resolvedModel,
      messages: messages.map((m) => ({
        role: m.role,
        content: textFromContent(m.content),
      })),
      stream: false,
    }),
  })

  const raw = await res.text()
  let data: XaiChatCompletionResponse
  try {
    data = raw ? (JSON.parse(raw) as XaiChatCompletionResponse) : {}
  } catch {
    throw new Error(`Invalid JSON from xAI (HTTP ${res.status})`)
  }

  if (!res.ok) {
    const snippet = raw.length > 400 ? `${raw.slice(0, 400)}…` : raw
    const msg =
      data.error?.message ?? (snippet.length > 0 ? snippet : `HTTP ${res.status}`)
    throw new Error(msg)
  }

  const choice = data.choices?.[0]
  const content = choice?.message?.content
  if (typeof content !== 'string' || !content.length) {
    throw new Error('No assistant message in xAI response')
  }

  return {
    reply: content,
    model: typeof data.model === 'string' ? data.model : resolvedModel,
    finishReason:
      typeof choice?.finish_reason === 'string' ? choice.finish_reason : null,
  }
}
