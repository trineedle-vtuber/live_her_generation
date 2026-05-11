export interface LiveHerWorkspaceRoot {
  path: string
  projectDriveRoot: string
  envKey: 'LIVEHER_DRIVE_ROOT' | 'PROJECT_DRIVE_ROOT'
  overridden: boolean
  /** 스팟 바로 아래 만들 표준 폴더 이름 목록 */
  subfolders: readonly string[]
  hint?: string
}

/** `liveher test 2` 스타일 — 스팟 아래 6개 한글 카테고리까지의 절대경로 */
export interface ResolvedSpotPaths {
  root: string
  character: string
  spot: string
  characterPath: string
  bannerPath: string
  spotPath: string
  presetName: string
  emotionImages: string
  /** ZIT 성인 레퍼런스(원본) */
  adultRefImages: string
  /** SeeDream 데이터셋 (로라 학습용) */
  loraDataset: string
  /** Face Swap 결과 등 최종 성인용 이미지 */
  imageAdult: string
  /** 성인용 영상 자동화 결과 */
  videoAdult: string
  generalVideo: string
}

class LiveHerWorkspaceClient {
  async getRoot(): Promise<LiveHerWorkspaceRoot> {
    const res = await fetch('/api/liveher/workspace/root')
    if (!res.ok) throw new Error(`workspace/root ${res.status}`)
    return (await res.json()) as LiveHerWorkspaceRoot
  }

  async listCharacters(): Promise<string[]> {
    const res = await fetch('/api/liveher/workspace/characters')
    const data = (await res.json()) as {
      success?: boolean
      characters?: string[]
      error?: string
    }
    if (!res.ok || !data.success) throw new Error(data.error || 'list characters failed')
    return data.characters ?? []
  }

  async listSpots(character: string): Promise<string[]> {
    const res = await fetch(
      `/api/liveher/workspace/characters/${encodeURIComponent(character)}/spots`,
    )
    const data = (await res.json()) as {
      success?: boolean
      spots?: string[]
      error?: string
    }
    if (!res.ok || !data.success) throw new Error(data.error || 'list spots failed')
    return data.spots ?? []
  }

  async resolve(character: string, spot: string): Promise<ResolvedSpotPaths> {
    const qs = new URLSearchParams({ character, spot }).toString()
    const res = await fetch(`/api/liveher/workspace/resolve?${qs}`)
    const data = (await res.json()) as {
      success?: boolean
      paths?: ResolvedSpotPaths
      error?: string
    }
    if (!res.ok || !data.success || !data.paths) {
      throw new Error(data.error || 'resolve failed')
    }
    return data.paths
  }

  async createFolders(
    character: string,
    spots: string[],
  ): Promise<{
    root: string
    created: string[]
    presetsCreated: string[]
  }> {
    const res = await fetch('/api/liveher/workspace/create-folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ character, spots }),
    })
    const data = (await res.json()) as {
      success?: boolean
      root?: string
      created?: string[]
      presetsCreated?: string[]
      error?: string
    }
    if (!res.ok || !data.success || !data.root) {
      throw new Error(data.error || 'create-folders failed')
    }
    return {
      root: data.root,
      created: data.created ?? [],
      presetsCreated: data.presetsCreated ?? [],
    }
  }
}

export const liveherWorkspaceClient = new LiveHerWorkspaceClient()
