import type { SavedRecord } from './useAutoSave'

export function AutoSaveBanner({
  active,
  canSave,
  busy,
  folderDisplay,
  extraHint,
}: {
  active: boolean
  canSave: boolean
  busy: boolean
  /** 저장 기준 폴더(절대 경로). */
  folderDisplay: string
  /** 예: "각도별 하위 폴더", "포즈별 하위 폴더" */
  extraHint?: string
}) {
  if (!canSave) {
    return (
      <p className="meta hint">
        자동 저장 비활성: 작업 공간에서 캐릭터·스팟을 선택하거나, 프리셋에 출력 경로가 있어야 합니다.
      </p>
    )
  }
  return (
    <p className="meta hint">
      {active ? '자동 저장 켜짐' : '자동 저장 꺼짐'}
      {' · 대상: '}
      <code>{folderDisplay}</code>
      {extraHint && (
        <>
          {' '}
          <span className="hint">({extraHint})</span>
        </>
      )}
      {busy && ' · 저장 중…'}
    </p>
  )
}

export function SavedList({ records }: { records: SavedRecord[] }) {
  if (records.length === 0) return null
  return (
    <ul className="saved-list">
      {records.map((r, i) => (
        <li key={`${r.url}-${i}`} className={r.error ? 'saved-list__err' : 'saved-list__ok'}>
          {r.error ? (
            <>
              <span>저장 실패: </span>
              <code>{r.error}</code>
            </>
          ) : (
            <>
              <span>저장됨: </span>
              <code>{r.path}</code>
              {typeof r.bytes === 'number' && (
                <span className="hint"> ({(r.bytes / 1024).toFixed(1)} KB)</span>
              )}
            </>
          )}
        </li>
      ))}
    </ul>
  )
}
