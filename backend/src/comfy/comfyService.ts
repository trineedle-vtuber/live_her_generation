import axios, { AxiosInstance } from 'axios'
import { v4 as uuidv4 } from 'uuid'

export interface ComfyWorkflow {
  [key: string]: {
    inputs: Record<string, unknown>
    class_type: string
    _meta?: unknown
  }
}

export interface QueuePromptResponse {
  prompt_id: string
  number: number
  node_errors?: Record<string, unknown>
}

export interface HistoryResponse {
  [prompt_id: string]: {
    outputs?: Record<
      string,
      {
        images?: Array<{ filename: string; subfolder: string; type: string }>
      }
    >
    status: {
      status_str: string
      completed: boolean
      messages?: [string, unknown][]
    }
  }
}

export class ComfyService {
  private apiUrl: string
  private httpClient: AxiosInstance
  private clientId: string

  constructor(url?: string, clientId?: string) {
    this.apiUrl = url || ''
    if (this.apiUrl) {
      try {
        new URL(this.apiUrl)
      } catch {
        this.apiUrl = ''
      }
    }
    this.httpClient = axios.create({
      baseURL: this.apiUrl || undefined,
      timeout: 120_000,
      headers: { 'Content-Type': 'application/json' },
      validateStatus: (s) => s < 500,
    })
    this.clientId = clientId || uuidv4()
  }

  setApiUrl(url: string): void {
    this.apiUrl = url.replace(/\/$/, '')
    this.httpClient.defaults.baseURL = this.apiUrl
  }

  getApiUrl(): string {
    return this.apiUrl
  }

  getClientId(): string {
    return this.clientId
  }

  async queuePrompt(workflow: ComfyWorkflow): Promise<QueuePromptResponse> {
    if (!this.apiUrl) {
      throw new Error('COMFYUI_API_URL is not configured')
    }
    await this.freeMemory({ freeMemory: true })
    const response = await this.httpClient.post('/prompt', {
      prompt: workflow,
      client_id: this.clientId,
    })
    if (response.status < 200 || response.status >= 300) {
      const errMsg =
        (response.data as { error?: { message?: string }; detail?: string })?.error
          ?.message ??
        (response.data as { detail?: string })?.detail ??
        JSON.stringify(response.data)
      throw new Error(`Comfy /prompt failed (${response.status}): ${errMsg}`)
    }
    return response.data
  }

  async getHistory(promptId?: string): Promise<HistoryResponse> {
    const url = promptId ? `/history/${promptId}` : '/history'
    const response = await this.httpClient.get(url)
    return response.data
  }

  async freeMemory(options?: { unloadModels?: boolean; freeMemory?: boolean }) {
    try {
      await this.httpClient.post('/free', {
        unload_models: options?.unloadModels ?? false,
        free_memory: options?.freeMemory ?? true,
      })
    } catch {
      /* non-fatal */
    }
  }

  async getObjectInfo(): Promise<Record<string, unknown>> {
    if (!this.apiUrl) {
      throw new Error('COMFYUI_API_URL is not configured')
    }
    const response = await this.httpClient.get('/object_info')
    return response.data
  }

  async uploadImage(
    imageBuffer: Buffer,
    filename: string,
    subfolder = '',
    type = 'input',
    overwrite = true,
  ): Promise<{ name: string; subfolder: string; type: string }> {
    if (!this.apiUrl) {
      throw new Error('COMFYUI_API_URL is not configured')
    }
    const FormData = (await import('form-data')).default
    const formData = new FormData()
    formData.append('image', imageBuffer, {
      filename,
      contentType: 'image/png',
    })
    if (subfolder) formData.append('subfolder', subfolder)
    formData.append('type', type)
    formData.append('overwrite', overwrite.toString())

    const response = await this.httpClient.post('/upload/image', formData, {
      headers: formData.getHeaders(),
    })
    if (response.status < 200 || response.status >= 300) {
      throw new Error(
        `Upload failed ${response.status}: ${JSON.stringify(response.data)}`,
      )
    }
    return response.data
  }

  async getImage(
    filename: string,
    subfolder = '',
    type = 'output',
  ): Promise<Buffer> {
    const params = new URLSearchParams({ filename, subfolder, type })
    const response = await this.httpClient.get(`/view?${params}`, {
      responseType: 'arraybuffer',
    })
    return Buffer.from(response.data)
  }

  async executeWorkflow(workflow: ComfyWorkflow): Promise<{
    prompt_id: string
    outputs: Record<
      string,
      {
        images?: Array<{ filename: string; subfolder: string; type: string }>
      }
    >
  }> {
    const queueResponse = await this.queuePrompt(workflow)
    const promptId = queueResponse.prompt_id

    if (
      queueResponse.node_errors &&
      Object.keys(queueResponse.node_errors).length > 0
    ) {
      throw new Error(
        `Workflow validation failed: ${JSON.stringify(queueResponse.node_errors)}`,
      )
    }

    return new Promise((resolve, reject) => {
      const maxAttempts = 120
      let attempts = 0

      const checkStatus = async () => {
        attempts++
        try {
          const history = await this.getHistory(promptId)
          const entry = history[promptId]
          if (entry) {
            const { status, outputs } = entry

            if (status.status_str === 'error') {
              let detail = 'error'
              const msgs = status.messages
              if (Array.isArray(msgs) && msgs.length > 0) {
                for (let i = msgs.length - 1; i >= 0; i--) {
                  const payload = msgs[i][1]
                  if (typeof payload === 'string') {
                    detail = payload
                    break
                  }
                  if (payload && typeof payload === 'object') {
                    const p = payload as Record<string, unknown>
                    detail =
                      (p.exception_message as string) ??
                      (p.message as string) ??
                      JSON.stringify(payload)
                    break
                  }
                }
              }
              reject(new Error(`Workflow execution failed: ${detail}`))
              return
            }

            if (status.completed && outputs && Object.keys(outputs).length > 0) {
              resolve({ prompt_id: promptId, outputs })
              return
            }
          }

          if (attempts >= maxAttempts) {
            reject(new Error('Workflow execution timeout'))
            return
          }
          setTimeout(checkStatus, 5000)
        } catch (err) {
          reject(err)
        }
      }

      setTimeout(checkStatus, 2000)
    })
  }
}

export const comfyService = new ComfyService()
