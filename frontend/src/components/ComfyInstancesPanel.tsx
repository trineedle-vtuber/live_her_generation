import { useCallback, useEffect, useState } from 'react'
import {
  comfyClient,
  type ComfyInstanceInfo,
  type DashboardInstance,
} from '../api/comfyClient'

/**
 * Header dropdown that lists registered ComfyUI instances and lets the user
 * add/remove them at runtime, see what's running on each pod, cancel pending
 * entries, and stop the RunPod itself.
 *
 * Mirrors the relevant slice of `auto-comfy` `ComfyInstancesDashboard`.
 *
 * Polls `/api/comfy/instances/dashboard` every 4s while open so the list of
 * running/pending jobs reflects what the FaceSwap and batch routes enqueue.
 */
export default function ComfyInstancesPanel() {
  const [open, setOpen] = useState(false)
  const [dashboard, setDashboard] = useState<DashboardInstance[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [newUrl, setNewUrl] = useState('')
  const [newName, setNewName] = useState('')

  const refresh = useCallback(async () => {
    try {
      const next = await comfyClient.getDashboard()
      setDashboard(next)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'load failed')
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void refresh()
    const id = window.setInterval(() => {
      void refresh()
    }, 4000)
    return () => window.clearInterval(id)
  }, [open, refresh])

  async function handleAdd() {
    if (!newUrl.trim()) {
      setError('URL을 입력하세요.')
      return
    }
    setBusy(true)
    try {
      await comfyClient.addInstance(newUrl.trim(), newName.trim() || undefined)
      setNewUrl('')
      setNewName('')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '추가 실패')
    } finally {
      setBusy(false)
    }
  }

  async function handleRemove(id: string) {
    if (!window.confirm(`인스턴스 '${id}' 를 제거할까요?`)) return
    setBusy(true)
    try {
      await comfyClient.removeInstance(id)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '제거 실패')
    } finally {
      setBusy(false)
    }
  }

  async function handleStopPod(inst: ComfyInstanceInfo) {
    if (!inst.podId) {
      setError(`'${inst.name}' 은 RunPod 프록시 URL이 아니라 podId 추출 불가`)
      return
    }
    if (!window.confirm(`Pod ${inst.podId} 를 정지할까요? (RUNPOD_API_KEY 필요)`))
      return
    setBusy(true)
    try {
      const ok = await comfyClient.stopPodById(inst.podId)
      if (!ok) setError('Pod 정지 실패 — 서버 로그/키 확인')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '정지 실패')
    } finally {
      setBusy(false)
    }
  }

  async function handleCancel(entryId: string) {
    setBusy(true)
    try {
      await comfyClient.cancelEntry(entryId)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '취소 실패')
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
        Comfy 인스턴스 / RunPod {open ? '▲' : '▼'}
      </button>
      {open && (
        <div className="workspace-folder-dropdown">
          <p className="workspace-folder-hint">
            <code>COMFYUI_API_URL_1..N</code> + <code>COMFYUI_NAME_1..N</code> 로 부팅 시 자동 등록되며, 아래에서 런타임에 추가/제거 가능. RunPod 정지는 <code>RUNPOD_API_KEY</code> 환경변수가 설정돼 있어야 동작합니다.
          </p>

          <div className="workspace-folder-row">
            <label>새 URL</label>
            <input
              type="text"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              placeholder="https://xxxx-8188.proxy.runpod.net"
              disabled={busy}
            />
          </div>
          <div className="workspace-folder-row">
            <label>이름 (선택)</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Moody Pod"
              disabled={busy}
            />
          </div>
          <button
            type="button"
            className="workspace-folder-submit preset-btn"
            onClick={() => void handleAdd()}
            disabled={busy}
          >
            {busy ? '처리 중…' : '인스턴스 추가'}
          </button>

          {error && <div className="workspace-folder-err">{error}</div>}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginTop: '0.4rem' }}>
            {dashboard === null && (
              <div className="workspace-folder-hint">로드 중…</div>
            )}
            {dashboard && dashboard.length === 0 && (
              <div className="workspace-folder-hint">
                등록된 인스턴스가 없습니다.
              </div>
            )}
            {dashboard?.map((inst) => (
              <div
                key={inst.id}
                style={{
                  border: '1px solid #2a2f3a',
                  borderRadius: 8,
                  padding: '0.5rem 0.7rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.3rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    <strong>{inst.name}</strong>
                    <code style={{ fontSize: '0.78rem', color: '#9aa4b2' }}>
                      {inst.url}
                    </code>
                    <span style={{ fontSize: '0.75rem', color: '#7c8493' }}>
                      id: {inst.id}
                      {inst.podId ? ` · pod: ${inst.podId}` : ''}
                      {inst.port ? ` · port: ${inst.port}` : ''}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '0.3rem' }}>
                    <button
                      type="button"
                      className="preset-btn"
                      onClick={() => void handleStopPod(inst)}
                      disabled={busy || !inst.podId}
                      title={inst.podId ? 'RunPod 정지' : 'RunPod 프록시 URL이 아님'}
                    >
                      Pod 정지
                    </button>
                    <button
                      type="button"
                      className="preset-btn"
                      onClick={() => void handleRemove(inst.id)}
                      disabled={busy}
                    >
                      제거
                    </button>
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', fontSize: '0.78rem', color: '#cbd0d8' }}>
                  <div>
                    실행 중:{' '}
                    {inst.running ? (
                      <code>
                        {inst.running.serviceType} · {inst.running.label}
                      </code>
                    ) : (
                      <span style={{ color: '#7c8493' }}>idle</span>
                    )}
                  </div>
                  <div>
                    대기:{' '}
                    {inst.pending.length === 0 ? (
                      <span style={{ color: '#7c8493' }}>없음</span>
                    ) : (
                      <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
                        {inst.pending.map((p) => (
                          <li key={p.entryId}>
                            <code>{p.serviceType} · {p.label}</code>{' '}
                            <button
                              type="button"
                              className="preset-btn"
                              style={{ marginLeft: '0.3rem', padding: '0.05rem 0.4rem' }}
                              onClick={() => void handleCancel(p.entryId)}
                              disabled={busy}
                            >
                              취소
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
