import { useWorkspace } from '../context/WorkspaceContext'
import {
  useLiveHerActivity,
  type LiveHerActivityPhase,
} from '../context/LiveHerActivityContext'
import { LIVEHER_TAB_LABELS, type LiveHerTab } from '../liveher/liveHerTabs'

function phaseShort(p: LiveHerActivityPhase): string {
  switch (p) {
    case 'running':
      return '진행'
    case 'done':
      return '완료'
    case 'error':
      return '오류'
    case 'idle':
      return '대기'
    default:
      return p
  }
}

export function LiveHerActivityStrip({
  activeTab,
  onSelectTab,
}: {
  activeTab: LiveHerTab
  onSelectTab: (t: LiveHerTab) => void
}) {
  const { character, spot } = useWorkspace()
  const { byTab, clearActivity } = useLiveHerActivity()

  const entries = (
    Object.entries(byTab) as [LiveHerTab, (typeof byTab)[LiveHerTab]][]
  )
    .filter((e): e is [LiveHerTab, NonNullable<(typeof byTab)[LiveHerTab]>] =>
      Boolean(e[1]),
    )
    .filter(([, s]) => s.phase !== 'idle')

  const workspaceLabel =
    character.trim() && spot.trim()
      ? `${character.trim()} · ${spot.trim()}`
      : '(캐릭터 · 스팟 미선택)'

  return (
    <div className="liveher-activity-strip" aria-label="작업 공간 및 진행 요약">
      <div className="liveher-activity-strip__workspace">
        <span className="liveher-activity-strip__workspace-label">현재 선택</span>
        <span className="liveher-activity-strip__workspace-value">{workspaceLabel}</span>
      </div>
      {entries.length > 0 && (
        <ul className="liveher-activity-strip__chips">
          {entries.map(([tab, s]) => {
            const ws = s.workspaceLabel?.trim()
            const canDismiss = s.phase === 'done' || s.phase === 'error'
            return (
              <li key={tab} className="liveher-activity-strip__chip-row">
                <button
                  type="button"
                  className={
                    tab === activeTab
                      ? 'liveher-activity-strip__chip liveher-activity-strip__chip--active'
                      : 'liveher-activity-strip__chip'
                  }
                  onClick={() => onSelectTab(tab)}
                >
                  <span className="liveher-activity-strip__chip-headline">
                    {ws ? `${ws} ` : ''}
                    {LIVEHER_TAB_LABELS[tab]}{' '}
                    <span
                      className={`liveher-activity-strip__chip-phase-label liveher-activity-strip__chip-phase-label--${s.phase}`}
                    >
                      {phaseShort(s.phase)}
                    </span>
                  </span>
                  {s.title ? (
                    <span className="liveher-activity-strip__chip-title">
                      {' '}
                      · {s.title}
                    </span>
                  ) : null}
                  {s.total != null && s.total > 0 && (
                    <span className="liveher-activity-strip__chip-count">
                      {' '}
                      {s.done ?? 0}/{s.total}
                    </span>
                  )}
                  {s.detail ? (
                    <span className="liveher-activity-strip__chip-detail">
                      {' '}
                      ({s.detail})
                    </span>
                  ) : null}
                </button>
                {canDismiss ? (
                  <button
                    type="button"
                    className="liveher-activity-strip__dismiss"
                    aria-label={`${LIVEHER_TAB_LABELS[tab]} 항목 제거`}
                    title="목록에서 제거"
                    onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      clearActivity(tab)
                    }}
                  >
                    ×
                  </button>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
