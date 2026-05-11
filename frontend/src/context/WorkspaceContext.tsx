import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  liveherWorkspaceClient,
  type LiveHerWorkspaceRoot,
  type ResolvedSpotPaths,
} from '../api/liveherWorkspaceClient'

const STORAGE_KEY = 'live-her-workspace-v1'

interface Stored {
  character: string
  spot: string
}

export interface WorkspaceState {
  character: string
  spot: string
  setCharacter: (c: string) => void
  setSpot: (s: string) => void
  paths: ResolvedSpotPaths | null
  resolveError: string | null
  refreshPaths: () => Promise<void>
  characterOptions: string[]
  spotOptions: string[]
  loadingLists: boolean
  workspaceReady: boolean
  reloadCharacterList: () => Promise<void>
  reloadSpotList: () => Promise<void>
  /** 서버 root 정보 (LIVEHER_DRIVE_ROOT vs PROJECT_DRIVE_ROOT). */
  rootInfo: LiveHerWorkspaceRoot | null
  /** 자동 로드용 preset 이름 (`${character} ${spot}`). */
  preferredPresetName: string
}

const WorkspaceContext = createContext<WorkspaceState | null>(null)

function loadStored(): Stored {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { character: '', spot: '' }
    const p = JSON.parse(raw) as Partial<Stored>
    return {
      character: typeof p.character === 'string' ? p.character : '',
      spot: typeof p.spot === 'string' ? p.spot : '',
    }
  } catch {
    return { character: '', spot: '' }
  }
}

function saveStored(c: string, s: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ character: c, spot: s }))
  } catch {
    /* ignore */
  }
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [character, setCharacterState] = useState('')
  const [spot, setSpotState] = useState('')
  const [paths, setPaths] = useState<ResolvedSpotPaths | null>(null)
  const [resolveError, setResolveError] = useState<string | null>(null)
  const [characterOptions, setCharacterOptions] = useState<string[]>([])
  const [spotOptions, setSpotOptions] = useState<string[]>([])
  const [loadingLists, setLoadingLists] = useState(false)
  const [rootInfo, setRootInfo] = useState<LiveHerWorkspaceRoot | null>(null)

  useEffect(() => {
    const s = loadStored()
    setCharacterState(s.character)
    setSpotState(s.spot)
  }, [])

  useEffect(() => {
    let cancelled = false
    void liveherWorkspaceClient
      .getRoot()
      .then((r) => {
        if (!cancelled) setRootInfo(r)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const setCharacter = useCallback((c: string) => {
    setCharacterState(c)
    setSpotState('')
    saveStored(c, '')
    setPaths(null)
    setResolveError(null)
  }, [])

  const setSpot = useCallback(
    (s: string) => {
      setSpotState(s)
      saveStored(character, s)
      setPaths(null)
      setResolveError(null)
    },
    [character],
  )

  const refreshPaths = useCallback(async () => {
    if (!character.trim() || !spot.trim()) {
      setPaths(null)
      setResolveError(null)
      return
    }
    try {
      const p = await liveherWorkspaceClient.resolve(
        character.trim(),
        spot.trim(),
      )
      setPaths(p)
      setResolveError(null)
    } catch (e) {
      setPaths(null)
      setResolveError(e instanceof Error ? e.message : String(e))
    }
  }, [character, spot])

  useEffect(() => {
    void refreshPaths()
  }, [refreshPaths])

  const reloadCharacterList = useCallback(async () => {
    setLoadingLists(true)
    try {
      const chars = await liveherWorkspaceClient.listCharacters()
      setCharacterOptions(chars)
    } catch {
      setCharacterOptions([])
    } finally {
      setLoadingLists(false)
    }
  }, [])

  useEffect(() => {
    void reloadCharacterList()
  }, [reloadCharacterList])

  const reloadSpotList = useCallback(async () => {
    if (!character.trim()) {
      setSpotOptions([])
      return
    }
    try {
      const list = await liveherWorkspaceClient.listSpots(character.trim())
      setSpotOptions(list)
    } catch {
      setSpotOptions([])
    }
  }, [character])

  useEffect(() => {
    void reloadSpotList()
  }, [reloadSpotList])

  const workspaceReady = Boolean(paths && !resolveError)

  const preferredPresetName =
    character.trim() && spot.trim()
      ? `${character.trim()} ${spot.trim()}`
      : ''

  const value = useMemo<WorkspaceState>(
    () => ({
      character,
      spot,
      setCharacter,
      setSpot,
      paths,
      resolveError,
      refreshPaths,
      characterOptions,
      spotOptions,
      loadingLists,
      workspaceReady,
      reloadCharacterList,
      reloadSpotList,
      rootInfo,
      preferredPresetName,
    }),
    [
      character,
      spot,
      setCharacter,
      setSpot,
      paths,
      resolveError,
      refreshPaths,
      characterOptions,
      spotOptions,
      loadingLists,
      workspaceReady,
      reloadCharacterList,
      reloadSpotList,
      rootInfo,
      preferredPresetName,
    ],
  )

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  )
}

export function useWorkspace(): WorkspaceState {
  const ctx = useContext(WorkspaceContext)
  if (!ctx) {
    throw new Error('useWorkspace must be used within WorkspaceProvider')
  }
  return ctx
}
