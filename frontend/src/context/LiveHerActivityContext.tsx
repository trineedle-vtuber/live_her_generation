import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { LiveHerTab } from '../liveher/liveHerTabs'

export type LiveHerActivityPhase = 'running' | 'done' | 'error' | 'idle'

export interface LiveHerActivitySnapshot {
  title: string
  phase: LiveHerActivityPhase
  /** 한 줄 라벨 — 예: `005 민지우 spot 1` (캐릭터·스팟 선택 시). */
  workspaceLabel?: string
  /** Inclusive progress hint (e.g. images done / total). */
  done?: number
  total?: number
  detail?: string
}

/** 활동 스트립용 — `캐릭터`와 `스팟`을 공백으로 잇습니다. */
export function formatActivityWorkspaceLabel(
  character: string,
  spot: string,
): string | undefined {
  const c = character.trim()
  const s = spot.trim()
  if (!c && !s) return undefined
  return [c, s].filter(Boolean).join(' ')
}

function mergeStickyWorkspaceLabel(
  prevSnap: LiveHerActivitySnapshot | undefined,
  snapshot: LiveHerActivitySnapshot,
): string | undefined {
  const pinned = prevSnap?.workspaceLabel?.trim()
  const incoming = snapshot.workspaceLabel?.trim()

  /** 이전 상태가 진행(run) 외였다면, 방금 새로 시작한 진행으로 보고 패널이 넘긴 레이블을 채택합니다. */
  const freshRunningStart =
    snapshot.phase === 'running' && prevSnap?.phase !== 'running'

  if (freshRunningStart) {
    if (incoming !== undefined && incoming !== '') return incoming
    return pinned || undefined
  }

  /** 동일 세션(진행→진행, 완료 후 재폴링·작업 공간 전환 등)에서는 처음 붙인 레이블을 유지합니다. */
  if (pinned !== undefined && pinned !== '') return pinned
  return incoming || undefined
}

interface LiveHerActivityContextValue {
  byTab: Partial<Record<LiveHerTab, LiveHerActivitySnapshot>>
  setActivity: (
    tab: LiveHerTab,
    snapshot: LiveHerActivitySnapshot | null,
  ) => void
  /** 스트립에서 완료·오류 칩을 닫을 때만 호출. 닫은 탭은 `phase: 'running'`(새 실행) 전까지 다시 띄우지 않습니다. */
  clearActivity: (tab: LiveHerTab) => void
}

const LiveHerActivityContext =
  createContext<LiveHerActivityContextValue | null>(null)

export function LiveHerActivityProvider({ children }: { children: ReactNode }) {
  const [byTab, setByTab] = useState<
    Partial<Record<LiveHerTab, LiveHerActivitySnapshot>>
  >({})

  /** `clearActivity`로 닫은 탭 — 작업 공간 전환 등으로 effect가 `done`/`idle`을 다시 밀어 넣는 것을 막습니다. */
  const dismissedTabsRef = useRef(new Set<LiveHerTab>())

  const setActivity = useCallback(
    (tab: LiveHerTab, snapshot: LiveHerActivitySnapshot | null) => {
      setByTab((prev) => {
        if (snapshot === null) {
          if (!(tab in prev)) return prev
          const next = { ...prev }
          delete next[tab]
          return next
        }

        if (dismissedTabsRef.current.has(tab)) {
          if (snapshot.phase !== 'running') {
            return prev
          }
          dismissedTabsRef.current.delete(tab)
        }

        const prevSnap = prev[tab]
        const workspaceLabel = mergeStickyWorkspaceLabel(prevSnap, snapshot)
        return {
          ...prev,
          [tab]: { ...snapshot, workspaceLabel },
        }
      })
    },
    [],
  )

  const clearActivity = useCallback((tab: LiveHerTab) => {
    dismissedTabsRef.current.add(tab)
    setByTab((prev) => {
      if (!(tab in prev)) return prev
      const next = { ...prev }
      delete next[tab]
      return next
    })
  }, [])

  const value = useMemo(
    () => ({ byTab, setActivity, clearActivity }),
    [byTab, setActivity, clearActivity],
  )

  return (
    <LiveHerActivityContext.Provider value={value}>
      {children}
    </LiveHerActivityContext.Provider>
  )
}

export function useLiveHerActivity(): LiveHerActivityContextValue {
  const ctx = useContext(LiveHerActivityContext)
  if (!ctx) {
    throw new Error('useLiveHerActivity must be used within LiveHerActivityProvider')
  }
  return ctx
}
