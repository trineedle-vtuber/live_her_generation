import {
  getXaiApiKey,
  getXaiBaseUrl,
  getXaiGrokModelDefault,
} from '../config.js'

export type GrokChatRole = 'system' | 'user' | 'assistant'

export type GrokChatMessage = {
  role: GrokChatRole
  content: string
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

export async function postGrokChat(
  messages: GrokChatMessage[],
  model?: string,
): Promise<GrokChatResult> {
  const resolvedModel = (model?.trim() || getXaiGrokModelDefault()).trim()
  const url = `${getXaiBaseUrl()}/chat/completions`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getXaiApiKey()}`,
    },
    body: JSON.stringify({
      model: resolvedModel,
      messages,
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
