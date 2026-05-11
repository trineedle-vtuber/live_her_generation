export async function postPickFolder(): Promise<
  | { ok: true; path: string }
  | { ok: false; cancelled?: boolean; error?: string }
> {
  const res = await fetch('/api/system/pick-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  const data = (await res.json()) as {
    success?: boolean
    path?: string
    cancelled?: boolean
    error?: string
    detail?: string
  }
  if (data.success && data.path) return { ok: true, path: data.path }
  return {
    ok: false,
    cancelled: data.cancelled,
    error: data.error ?? data.detail ?? `HTTP ${res.status}`,
  }
}

export async function postOpenFolder(folderPath: string): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch('/api/system/open-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: folderPath }),
  })
  const data = (await res.json()) as { success?: boolean; error?: string }
  if (data.success) return { ok: true }
  return { ok: false, error: data.error ?? `HTTP ${res.status}` }
}
