/** LiveHer 백엔드에 내장된 Seedance 라우터 (별도 auto-comfy 프로세스 불필요). */
const ROOT = '/api/liveher/seedance'

async function parseJson(res: Response): Promise<unknown> {
  const t = await res.text()
  try {
    return JSON.parse(t) as unknown
  } catch {
    return { raw: t }
  }
}

export const generalVideoAutomationClient = {
  async scan(body: Record<string, unknown>): Promise<{
    ok: boolean
    status: number
    data: unknown
  }> {
    const res = await fetch(`${ROOT}/automation/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await parseJson(res)
    return { ok: res.ok, status: res.status, data }
  },

  async run(body: Record<string, unknown>): Promise<{
    ok: boolean
    status: number
    data: unknown
  }> {
    const res = await fetch(`${ROOT}/automation/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await parseJson(res)
    return { ok: res.ok, status: res.status, data }
  },

  async getJob(jobId: string): Promise<{ ok: boolean; data: unknown }> {
    const res = await fetch(
      `${ROOT}/job/${encodeURIComponent(jobId)}`,
    )
    const data = await parseJson(res)
    return { ok: res.ok, data }
  },

  async getQueues(): Promise<{ ok: boolean; data: unknown }> {
    const res = await fetch(`${ROOT}/queues`)
    const data = await parseJson(res)
    return { ok: res.ok, data }
  },

  async queueControl(payload: {
    action: 'pause' | 'resume' | 'stop'
    queue?: number
  }): Promise<{ ok: boolean; data: unknown }> {
    const res = await fetch(`${ROOT}/queue-control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const data = await parseJson(res)
    return { ok: res.ok, data }
  },
}
