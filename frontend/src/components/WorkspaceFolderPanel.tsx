import { useState } from 'react'
import { liveherWorkspaceClient } from '../api/liveherWorkspaceClient'
import { useWorkspace } from '../context/WorkspaceContext'

/**
 * auto-comfy `WorkspaceFolderPanel` 의 LiveHer 포팅.
 *  - 캐릭터 아래 `배너`, 각 스팟 아래 한글 카테고리 4개만 생성 + 빈 프리셋(`${character} ${spot}.json`).
 *  - 폴더 이름 변경은 `backend/src/liveher/folderLayout.ts` 와 `frontend/src/liveher/outputLayout.ts` 를 함께 수정.
 */
export default function WorkspaceFolderPanel() {
  const { reloadCharacterList, setCharacter, setSpot } = useWorkspace()
  const [open, setOpen] = useState(false)
  const [characterInput, setCharacterInput] = useState('')
  const [spotCount, setSpotCount] = useState(1)
  const [spotNames, setSpotNames] = useState<string[]>([''])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const adjustSpotCount = (n: number) => {
    const next = Math.max(1, Math.min(20, n))
    setSpotCount(next)
    setSpotNames((prev) => {
      const arr = [...prev]
      while (arr.length < next) arr.push('')
      return arr.slice(0, next)
    })
  }

  const setSpotName = (i: number, v: string) => {
    setSpotNames((prev) => {
      const arr = [...prev]
      arr[i] = v
      return arr
    })
  }

  async function handleCreate() {
    setError(null)
    setMessage(null)
    const spots = spotNames.map((s) => s.trim()).filter(Boolean)
    if (!characterInput.trim()) {
      setError('캐릭터 이름을 입력하세요.')
      return
    }
    if (spots.length === 0) {
      setError('스팟 이름을 하나 이상 입력하세요.')
      return
    }
    setBusy(true)
    try {
      const data = await liveherWorkspaceClient.createFolders(
        characterInput.trim(),
        spots,
      )
      const presetSummary =
        data.presetsCreated.length > 0
          ? ` · 프리셋 ${data.presetsCreated.length}개 생성`
          : ' · 기존 프리셋 유지'
      setMessage(
        `${data.created.length}개 폴더 생성${presetSummary} · 루트: ${data.root}`,
      )
      await reloadCharacterList()
      // 첫 스팟으로 자동 전환해 바로 작업 시작
      setCharacter(characterInput.trim())
      setSpot(spots[0])
    } catch (e) {
      setError(e instanceof Error ? e.message : '생성 실패')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="workspace-folder-panel">
      <button
        type="button"
        className="workspace-folder-toggle preset-btn"
        onClick={() => setOpen(!open)}
      >
        폴더 구조 생성 {open ? '▲' : '▼'}
      </button>
      {open && (
        <div className="workspace-folder-dropdown">
          <p className="workspace-folder-hint">
            드라이브 루트 아래에 <code>{'<character>/배너'}</code> +{' '}
            <code>{'<character>/<spot>/'}</code> 아래 한글 카테고리 6개(<code>감정별 이미지</code>,{' '}
            <code>레퍼런스 성인용 이미지</code>, <code>로라 제작용 이미지셋</code>,{' '}
            <code>성인용 이미지</code>, <code>성인용 영상</code>, <code>일반 영상</code>)를 만들고,
            각 스팟마다 <code>{'<character> <spot>.json'}</code> 프리셋을 새로 만들 때{' '}
            <code>faceSwapExtraPrefix</code> 에 Face Swap 기본 PREFIX 가 자동으로 채워집니다 (수정·삭제 가능).
            카테고리 이름 변경은 <code>backend/src/liveher/folderLayout.ts</code> 와{' '}
            <code>frontend/src/liveher/outputLayout.ts</code> 를 같이 수정하세요.
          </p>
          <div className="workspace-folder-row">
            <label>캐릭터 이름</label>
            <input
              type="text"
              value={characterInput}
              onChange={(e) => setCharacterInput(e.target.value)}
              placeholder="예: 아리나"
              disabled={busy}
            />
          </div>
          <div className="workspace-folder-row">
            <label>스팟 개수</label>
            <input
              type="number"
              min={1}
              max={20}
              value={spotCount}
              onChange={(e) => adjustSpotCount(parseInt(e.target.value, 10) || 1)}
              disabled={busy}
            />
          </div>
          {spotNames.map((name, i) => (
            <div key={i} className="workspace-folder-row">
              <label>스팟 {i + 1}</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setSpotName(i, e.target.value)}
                placeholder={`예: spot ${i + 1} (예: v1, Korean, 학교 복도)`}
                disabled={busy}
              />
            </div>
          ))}
          <button
            type="button"
            className="workspace-folder-submit preset-btn"
            onClick={() => void handleCreate()}
            disabled={busy}
          >
            {busy ? '생성 중…' : '폴더 + 프리셋 생성'}
          </button>
          {message && <div className="workspace-folder-msg">{message}</div>}
          {error && <div className="workspace-folder-err">{error}</div>}
        </div>
      )}
    </div>
  )
}
