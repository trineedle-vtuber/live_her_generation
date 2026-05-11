import { useState } from 'react'
import { postOpenFolder } from '../api/systemFolderClient'
import { useWorkspace } from '../context/WorkspaceContext'

/**
 * auto-comfy `WorkspaceSelector` 와 같은 UX:
 *   `<character>` + `<spot>` 두 단계 드롭다운, 선택 시 paths 자동 갱신.
 *   resolved spot 경로 이하 한글 카테고리(`감정별 이미지` 등)에 탭별로 저장되며,
 *   같은 이름 (`${character} ${spot}`) 의 프리셋이 있으면 자동 로드된다.
 */
export default function WorkspaceSelector({
  autoSave,
  onAutoSaveChange,
}: {
  autoSave: boolean
  onAutoSaveChange: (v: boolean) => void
}) {
  const {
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
    rootInfo,
  } = useWorkspace()
  const [openHint, setOpenHint] = useState<string | null>(null)

  async function openInExplorer(p: string) {
    setOpenHint(null)
    const r = await postOpenFolder(p)
    if (!r.ok) {
      setOpenHint(r.error ?? '열기 실패')
      setTimeout(() => setOpenHint(null), 3000)
    }
  }

  return (
    <div className="workspace-selector">
      <div className="workspace-selector-row">
        <span className="workspace-selector-label">작업 공간</span>
        <select
          className="workspace-selector-select"
          value={character}
          onChange={(e) => setCharacter(e.target.value)}
          disabled={loadingLists}
        >
          <option value="">— 캐릭터 —</option>
          {characterOptions.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <span className="workspace-selector-sep">/</span>
        <select
          className="workspace-selector-select workspace-selector-spot"
          value={spot}
          onChange={(e) => setSpot(e.target.value)}
          disabled={!character.trim()}
        >
          <option value="">— 스팟 —</option>
          {spotOptions.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="workspace-selector-refresh preset-btn"
          onClick={() => void refreshPaths()}
          title="폴더 다시 확인"
        >
          ↻
        </button>
        {workspaceReady && paths && (
          <span className="workspace-selector-ok" title={paths.spotPath}>
            경로 확인됨
          </span>
        )}
        {resolveError && (
          <span className="workspace-selector-err" title={resolveError}>
            경로 오류
          </span>
        )}
      </div>
      {rootInfo && (
        <p className="workspace-selector-root">
          루트 (<code>{rootInfo.envKey}</code>): <code>{rootInfo.path}</code>
          {rootInfo.overridden && (
            <span className="hint"> (LIVEHER_DRIVE_ROOT 로 분리 사용 중)</span>
          )}
          <button
            type="button"
            className="preset-btn workspace-selector-open"
            onClick={() => void openInExplorer(rootInfo.path)}
            title="루트를 탐색기로 열기"
          >
            루트 열기
          </button>
        </p>
      )}
      {paths && (
        <p className="workspace-selector-paths">
          스팟: <code>{paths.spotPath}</code>
          <span className="hint">
            {' · 저장 위치는 탭마다 '}
            <code>감정별 이미지</code> / <code>성인용 이미지</code> 등으로 나뉩니다 (
            <code>frontend/src/liveher/outputLayout.ts</code>
            에서 수정).
          </span>
          <button
            type="button"
            className="preset-btn workspace-selector-open"
            onClick={() => void openInExplorer(paths.spotPath)}
            title="스팟 폴더를 탐색기로 열기"
          >
            스팟 열기
          </button>
        </p>
      )}
      <label className="workspace-selector-autosave">
        <input
          type="checkbox"
          checked={autoSave}
          onChange={(e) => onAutoSaveChange(e.target.checked)}
        />
        <span>
          생성 직후 결과(URL)를 출력 폴더에 자동 저장 (auto-comfy `/save-video` 와 동등)
        </span>
      </label>
      {openHint && <p className="workspace-selector-err">{openHint}</p>}
    </div>
  )
}
