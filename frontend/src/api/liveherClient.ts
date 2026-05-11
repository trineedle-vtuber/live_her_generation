export interface SaveMediaArgs {
  url: string
  folderPath: string
  /** 폴더 안 하위 폴더 (예: 'ZIT_Base' 또는 'SeeDream/3-4 right'). 슬래시로 중첩 가능. */
  subfolder?: string
  /** 명시 파일명. 미지정 시 defaultBase + 확장자 자동 추론. */
  fileName?: string
  /** fileName 미지정 시 사용할 베이스명 (확장자 없이). */
  defaultBase?: string
}

export interface SaveMediaResult {
  success: true
  path: string
  bytes: number
  contentType?: string
}

export class LiveHerClient {
  async getWorkspaceRoot(): Promise<{ path: string; envKey: string; hint: string }> {
    const res = await fetch('/api/liveher/workspace/root')
    if (!res.ok) throw new Error(`workspace/root ${res.status}`)
    return (await res.json()) as { path: string; envKey: string; hint: string }
  }

  /**
   * URL/data URI를 폴더에 저장. auto-comfy `/save-video` 와 같은 패턴.
   * folderPath가 비어있으면 호출하지 말 것 (UI에서 가드).
   */
  async saveMedia(args: SaveMediaArgs): Promise<SaveMediaResult> {
    const res = await fetch('/api/liveher/workspace/save-media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    })
    const data = (await res.json()) as { error?: string } & SaveMediaResult
    if (!res.ok || !('success' in data) || !data.success) {
      throw new Error(data.error || `save-media ${res.status}`)
    }
    return data
  }

  async saveText(args: {
    folderPath: string
    fileName?: string
    content: string
  }): Promise<{ success: true; path: string }> {
    const res = await fetch('/api/liveher/workspace/save-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    })
    const data = (await res.json()) as {
      success?: boolean
      error?: string
      path?: string
    }
    if (!res.ok || !data.success || !data.path) {
      throw new Error(data.error || `save-text ${res.status}`)
    }
    return { success: true, path: data.path }
  }
}

export const liveherClient = new LiveHerClient()
