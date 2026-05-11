import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  FaceSwapLoraEntry,
  LiveHerPresetFields,
} from '../types/characterPreset'
import { liveherClient } from '../api/liveherClient'
import { comfyClient, type ComfyInstanceInfo } from '../api/comfyClient'
import {
  adultRefBatchClient,
  type AdultRefBatchJob,
  type AdultRefSeedMode,
} from '../api/adultRefBatchClient'
import { faceMaskClient, type FaceMaskAvailability } from '../api/faceMaskClient'
import {
  faceSwapBatchClient,
  type FaceSwapBatchJob,
} from '../api/faceSwapBatchClient'
import { useWorkspace } from '../context/WorkspaceContext'
import { timestampSlug, useAutoSave } from './useAutoSave'
import { AutoSaveBanner, SavedList } from './SaveStatus'

export type PatchPreset = (p: Partial<LiveHerPresetFields>) => void

function formatElapsedMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}초`
  const m = Math.floor(ms / 60_000)
  const s = ((ms % 60_000) / 1000).toFixed(0)
  return `${m}분 ${s}초`
}

function mediaSrcWithBust(url: string, bust: string): string {
  try {
    const u = new URL(url)
    u.searchParams.set('_cb', bust)
    return u.href
  } catch {
    const sep = url.includes('?') ? '&' : '?'
    return `${url}${sep}_cb=${encodeURIComponent(bust)}`
  }
}

function combinePrompt(prefix: string | undefined, body: string): string {
  const p = prefix?.trim() ?? ''
  const b = body.trim()
  if (!p) return b
  if (!b) return p
  return `${p}\n${b}`
}

/** `/dataset-run` 한 행 */
type SeedreamAngleResult = {
  angle: string
  ok: boolean
  imageUrls?: string[]
  error?: string
}

/** 로그·표시용 — 쿼리(서명) 제거해 한 줄로 짧게 */
function shortenHttpUrlForDisplay(url: string): string {
  try {
    const u = new URL(url)
    const base = `${u.origin}${u.pathname}`
    return base.length > 100 ? `${base.slice(0, 97)}…` : base
  } catch {
    return url.length > 100 ? `${url.slice(0, 97)}…` : url
  }
}

function formatSeedreamBatchLog(results: SeedreamAngleResult[], ranAt: Date): string {
  const iso = ranAt.toISOString()
  const ok = results.filter((r) => r.ok)
  const fail = results.filter((r) => !r.ok)
  const lines: string[] = [
    '=== SeeDream 배치 요약 ===',
    `실행 시각 (UTC): ${iso}`,
    `성공: ${ok.length} | 실패: ${fail.length} | 합계: ${results.length}`,
    '',
  ]

  if (fail.length > 0) {
    lines.push('[실패]')
    for (const r of fail) {
      lines.push(`✗ ${r.angle}`)
      lines.push(`  ${(r.error ?? '(메시지 없음)').replace(/\n/g, '\n  ')}`)
    }
    lines.push('')
  } else {
    lines.push('[실패] 없음')
    lines.push('')
  }

  if (ok.length > 0) {
    lines.push('[성공 · 각도별 · 서명 제외 URL]')
    for (const r of ok) {
      const urls = r.imageUrls ?? []
      if (urls.length === 0) lines.push(`✓ ${r.angle}: (URL 없음)`)
      else {
        urls.forEach((u, i) => {
          const tag = urls.length > 1 ? ` #${i + 1}` : ''
          lines.push(`✓ ${r.angle}${tag}: ${shortenHttpUrlForDisplay(u)}`)
        })
      }
    }
    lines.push('')
    lines.push('[성공 · 원본 URL 전체 — 저장·복사용]')
    for (const r of ok) {
      const urls = r.imageUrls ?? []
      urls.forEach((u, i) => {
        const tag = urls.length > 1 ? ` #${i + 1}` : ''
        lines.push(`${r.angle}${tag}: ${u}`)
      })
    }
  } else {
    lines.push('[성공] 없음')
  }

  return lines.join('\n')
}

/** ZIT 한 호출 결과 (이미지 1장). */
interface ZitResult {
  /** 안정적인 React key — 응답 도착 순서대로 고유. */
  key: string
  imageUrl: string
  requestId: string | null
  seed: string | null
}

export function LiveHerZitBasePanel({
  presetFields,
  patchPreset,
  saveFolderBase,
}: {
  presetFields: LiveHerPresetFields
  patchPreset: PatchPreset
  saveFolderBase: string
}) {
  const [prompt, setPrompt] = useState('')
  const [size, setSize] = useState('1024*1536')
  const [seed, setSeed] = useState('')
  /** 한 번의 "생성" 클릭으로 발사할 ZIT 호출 수 (ZIT API 는 1회 호출당 1장
   *  반환이라 클라이언트에서 N 개 병렬 호출). */
  const [count, setCount] = useState(1)
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  })
  const [error, setError] = useState<string | null>(null)
  const [results, setResults] = useState<ZitResult[]>([])
  const [elapsedLabel, setElapsedLabel] = useState<string | null>(null)

  // 자동 저장 트리거는 끄고, 수동 저장(=`saveOne`) + records 표시용으로만 사용.
  // (`autoSaveEnabled=false` → `active=false` → onSubmit 안에서 자동 저장 호출 없음.)
  const manualSave = useAutoSave(saveFolderBase, false)

  async function generateOne(seedToUse: number | null): Promise<ZitResult> {
    const finalPrompt = combinePrompt(presetFields.characterPrefix, prompt)
    const body: Record<string, unknown> = { prompt: finalPrompt, size }
    if (seedToUse !== null) body.seed = seedToUse
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    })
    const data = (await res.json()) as {
      error?: string
      imageUrl?: string
      requestId?: string
      seed?: number
    }
    if (!res.ok) throw new Error(data.error ?? res.statusText)
    if (!data.imageUrl) throw new Error('upstream returned no image url')
    return {
      key: `${data.requestId ?? data.imageUrl}-${data.seed ?? Math.random()}`,
      imageUrl: data.imageUrl,
      requestId: data.requestId ?? null,
      seed: typeof data.seed === 'number' ? String(data.seed) : null,
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setResults([])
    setElapsedLabel(null)
    manualSave.reset()
    const total = Math.max(1, Math.min(6, Math.floor(count)))
    setProgress({ done: 0, total })
    setLoading(true)
    const t0 = performance.now()
    try {
      // base seed 가 있으면 seed+i (재현 가능), 없으면 매 호출 서버측 랜덤.
      const baseSeed =
        seed.trim() !== '' && Number.isFinite(Number(seed))
          ? Number(seed)
          : null
      const tasks = Array.from({ length: total }, (_, i) =>
        generateOne(baseSeed !== null ? baseSeed + i : null)
          .then((r) => {
            // 도착 순서대로 results 에 push (병렬이라 순서가 시드 i 와 일치하지 않을 수 있음).
            setResults((prev) => [...prev, r])
            setProgress((p) => ({ ...p, done: p.done + 1 }))
          })
          .catch((err: unknown) => {
            setProgress((p) => ({ ...p, done: p.done + 1 }))
            const msg = err instanceof Error ? err.message : '요청 실패'
            // 단일 실패는 상단 에러 영역에만 표시 (다른 호출은 계속).
            setError((prev) => (prev ? `${prev}\n${msg}` : msg))
          }),
      )
      await Promise.all(tasks)
    } finally {
      setLoading(false)
      setElapsedLabel(formatElapsedMs(performance.now() - t0))
    }
  }

  async function saveOneResult(r: ZitResult) {
    const ts = timestampSlug()
    await manualSave.saveOne({
      url: r.imageUrl,
      defaultBase: `zit-base-${ts}-${r.requestId ?? r.seed ?? 'manual'}`,
    })
  }

  async function saveAllResults() {
    if (results.length === 0) return
    const ts = timestampSlug()
    await manualSave.saveUrls(
      results.map((r, idx) => ({
        url: r.imageUrl,
        defaultBase: `zit-base-${ts}-${r.requestId ?? r.seed ?? `idx-${idx + 1}`}`,
      })),
    )
  }

  const canSave = manualSave.canSave
  const saveBusy = manualSave.busy

  return (
    <section className="panel">
      <p className="sub panel-intro">
        ZIT(Z-Image Spicy)로 캐릭터 기반 이미지를 만듭니다. 자동 저장 없음 — 결과는 아래에서 직접 확인하고 마음에 드는 것만 저장하세요.
      </p>
      <form className="form" onSubmit={(e) => void onSubmit(e)}>
        <label className="field">
          <span>캐릭터 접두 (프리셋 characterPrefix)</span>
          <textarea
            value={presetFields.characterPrefix ?? ''}
            onChange={(e) => patchPreset({ characterPrefix: e.target.value })}
            rows={3}
            placeholder="체형·헤어·스타일 등 고정 묘사"
          />
        </label>
        <label className="field">
          <span>추가 프롬프트</span>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={5}
            required
            placeholder="포즈·의상·배경 등 이번 생성에만 쓸 내용"
          />
        </label>
        <label className="field">
          <span>가로×세로 (예: 1024*1536)</span>
          <input
            type="text"
            value={size}
            onChange={(e) => setSize(e.target.value)}
          />
        </label>
        <label className="field">
          <span>
            배치 수 (1–6) — 한 번 누르면 N장 병렬 생성.{' '}
            {seed.trim() === ''
              ? '시드 비어있으면 모두 서버측 랜덤.'
              : '시드 입력 시 seed+0, seed+1, … 순으로 결정적 재현.'}
          </span>
          <input
            type="number"
            min={1}
            max={6}
            value={count}
            onChange={(e) =>
              setCount(Math.max(1, Math.min(6, Number(e.target.value) || 1)))
            }
          />
        </label>
        <label className="field">
          <span>시드 (선택)</span>
          <input
            type="text"
            inputMode="numeric"
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
          />
        </label>
        <button type="submit" disabled={loading}>
          {loading
            ? `생성 중… ${progress.done}/${progress.total}`
            : `기반 이미지 생성 ×${count}`}
        </button>
      </form>
      {error && <p className="err">{error}</p>}
      {elapsedLabel !== null && (
        <p className="meta">
          소요: <strong>{elapsedLabel}</strong>
          {results.length > 0 && (
            <>
              {' '}· 성공 <strong>{results.length}</strong>/{progress.total}
            </>
          )}
        </p>
      )}

      {results.length > 0 && (
        <div
          className="meta"
          style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}
        >
          <span>
            저장 폴더:{' '}
            {canSave ? <code>{saveFolderBase}</code> : <em>없음 (작업 공간 선택 필요)</em>}
          </span>
          {canSave && (
            <button
              type="button"
              disabled={saveBusy}
              onClick={() => void saveAllResults()}
            >
              {saveBusy ? '저장 중…' : `전체 저장 (${results.length}장)`}
            </button>
          )}
        </div>
      )}

      {results.length > 0 && (
        <div
          className="result-grid"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
            gap: '0.75rem',
            marginTop: '0.5rem',
          }}
        >
          {results.map((r) => (
            <figure
              key={r.key}
              className="result"
              style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '0.25rem' }}
            >
              <img
                src={mediaSrcWithBust(r.imageUrl, r.requestId ?? r.imageUrl)}
                alt="결과"
                style={{ width: '100%', height: 'auto', borderRadius: 4 }}
              />
              <figcaption className="meta" style={{ display: 'grid', gap: 2 }}>
                {r.seed !== null && (
                  <span>
                    seed <code>{r.seed}</code>
                  </span>
                )}
                {r.requestId && (
                  <span>
                    task <code>{r.requestId.slice(0, 12)}…</code>
                  </span>
                )}
                <span style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <a href={r.imageUrl} target="_blank" rel="noreferrer">
                    원본 URL
                  </a>
                  {canSave && (
                    <button
                      type="button"
                      className="preset-btn"
                      disabled={saveBusy}
                      onClick={() => void saveOneResult(r)}
                    >
                      이 결과 저장
                    </button>
                  )}
                </span>
              </figcaption>
            </figure>
          ))}
        </div>
      )}

      <SavedList records={manualSave.records} />
    </section>
  )
}

export function LiveHerSeedreamPanel({
  presetFields,
  patchPreset,
  saveFolderBase,
}: {
  presetFields: LiveHerPresetFields
  patchPreset: PatchPreset
  saveFolderBase: string
}) {
  const [angleKeys, setAngleKeys] = useState<string[]>([])
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [file, setFile] = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [log, setLog] = useState<string>('')
  const [results, setResults] = useState<SeedreamAngleResult[]>([])
  const [saveBusy, setSaveBusy] = useState(false)
  const [saveHint, setSaveHint] = useState<string | null>(null)
  const autoSave = useAutoSave(saveFolderBase, presetFields.autoSaveToFolder ?? true)

  const seedreamOk = useMemo(() => results.filter((r) => r.ok), [results])
  const seedreamFail = useMemo(() => results.filter((r) => !r.ok), [results])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/api/liveher/data/dataset-angles')
        const data = (await res.json()) as Record<string, unknown>
        if (!res.ok) throw new Error((data as { error?: string }).error ?? 'load failed')
        const keys = Object.keys(data).filter((k) => !k.startsWith('$'))
        if (!cancelled) {
          setAngleKeys(keys)
          const sel: Record<string, boolean> = {}
          for (const k of keys) sel[k] = keys.length <= 8
          setSelected(sel)
        }
      } catch (e) {
        if (!cancelled)
          setError(e instanceof Error ? e.message : '각도 설정을 불러오지 못했습니다')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  async function runBatch() {
    setError(null)
    setLog('')
    setResults([])
    autoSave.reset()
    if (!file) {
      setError('참조 이미지를 선택하세요')
      return
    }
    const angles = angleKeys.filter((k) => selected[k])
    if (angles.length < 1) {
      setError('각도를 하나 이상 선택하세요')
      return
    }
    setLoading(true)
    try {
      const fd = new FormData()
      fd.append('image', file)
      fd.append('angles', JSON.stringify(angles))
      fd.append('prefix', presetFields.seedreamExtraPrefix ?? '')
      const res = await fetch('/api/liveher/seedream/dataset-run', {
        method: 'POST',
        body: fd,
      })
      const data = (await res.json()) as {
        error?: string
        results?: SeedreamAngleResult[]
      }
      if (!res.ok) throw new Error(data.error ?? res.statusText)
      const list = data.results ?? []
      const ranAt = new Date()
      setLog(formatSeedreamBatchLog(list, ranAt))
      setResults(list)

      if (autoSave.active) {
        const ts = timestampSlug()
        const items: Array<{ url: string; defaultBase: string }> = []
        for (const r of list) {
          if (!r.ok) continue
          const angleSafe = r.angle.replace(/[\\/]/g, '_')
          const urls = r.imageUrls ?? []
          urls.forEach((url, idx) => {
            items.push({
              url,
              // 로라 제작용 이미지셋 루트에만 저장 (각도별 하위 폴더 없음).
              defaultBase: `${angleSafe}-${ts}-${idx + 1}`,
            })
          })
        }
        await autoSave.saveUrls(items)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '실패')
    } finally {
      setLoading(false)
    }
  }

  async function saveAllResults() {
    if (results.length === 0) return
    const ts = timestampSlug()
    const items: Array<{ url: string; defaultBase: string }> = []
    for (const r of results) {
      if (!r.ok) continue
      const angleSafe = r.angle.replace(/[\\/]/g, '_')
      const urls = r.imageUrls ?? []
      urls.forEach((url, idx) => {
        items.push({
          url,
          defaultBase: `${angleSafe}-${ts}-${idx + 1}`,
        })
      })
    }
    await autoSave.saveUrls(items)
  }

  async function saveLogToFolder() {
    setSaveHint(null)
    const folder = saveFolderBase.trim()
    if (!folder) {
      setError('저장할 폴더가 없습니다. 작업 공간을 선택하세요.')
      return
    }
    if (!log.trim()) {
      setError('저장할 로그가 없습니다. 먼저 배치를 실행하세요.')
      return
    }
    setSaveBusy(true)
    setError(null)
    try {
      const fileName = `seedream-${timestampSlug()}.txt`
      const data = await liveherClient.saveText({
        folderPath: folder,
        fileName,
        content: log,
      })
      setSaveHint(data.path ? `저장됨: ${data.path}` : '저장 완료')
      setTimeout(() => setSaveHint(null), 4000)
    } catch (e) {
      setError(e instanceof Error ? e.message : '파일 저장 실패')
    } finally {
      setSaveBusy(false)
    }
  }

  return (
    <section className="panel">
      <p className="sub panel-intro">
        SeeDream — 참조 이미지로 각도별 데이터셋 이미지를 순차 생성합니다.{' '}
        <code>ARK_API_KEY</code> 필요. 백엔드에서는 Ark 요청의 <code>model</code> 필드에 다음 중 하나를 넣습니다:{' '}
        콘솔 <strong>추론 엔드포인트</strong>를 쓰면 문서대로 <code>ep-…</code> Endpoint ID만 넣고 (
        <code>SEEDREAM_MODEL</code> 또는 예전 이름 <code>SEEDREAM_ENDPOINT_ID</code>),{' '}
        직접 파운데이션 호출이면 전체 Model ID(예: <code>seedream-4-5-251128</code>).{' '}
        짧은 <code>seedream-4-5</code> 만으로는 거절될 수 있습니다. 실행 로그는 헤더의{' '}
        <strong>로컬 출력 폴더</strong>에 텍스트로 저장할 수 있습니다.
      </p>
      <label className="field">
        <span>각도 공통 접두 (프리셋 seedreamExtraPrefix)</span>
        <textarea
          value={presetFields.seedreamExtraPrefix ?? ''}
          onChange={(e) => patchPreset({ seedreamExtraPrefix: e.target.value })}
          rows={2}
          placeholder="모든 각도 프롬프트 앞에 붙습니다"
        />
      </label>
      <label className="field">
        <span>참조 이미지 (베이스)</span>
        <input
          type="file"
          accept="image/*"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </label>
      <fieldset className="angle-grid">
        <legend>각도 선택</legend>
        <div className="angle-checkboxes">
          {angleKeys.map((k) => (
            <label key={k} className="angle-check">
              <input
                type="checkbox"
                checked={!!selected[k]}
                onChange={(e) =>
                  setSelected((prev) => ({ ...prev, [k]: e.target.checked }))
                }
              />
              {k}
            </label>
          ))}
        </div>
      </fieldset>
      <button type="button" disabled={loading} onClick={() => void runBatch()}>
        {loading ? '생성 중…' : '선택 각도 배치 실행'}
      </button>
      <AutoSaveBanner
        canSave={autoSave.canSave}
        active={autoSave.active}
        busy={autoSave.busy}
        folderDisplay={saveFolderBase}
        extraHint="같은 폴더에 평면 저장 · 각도는 파일명 접두에 포함"
      />
      {error && <p className="err">{error}</p>}
      {results.length > 0 && (
        <>
          <div className="seedream-run-report">
            <p className="seedream-run-report__summary">
              실행 결과:{' '}
              <strong className="seedream-run-report__ok-num">성공 {seedreamOk.length}</strong>
              {' · '}
              <strong className="seedream-run-report__fail-num">실패 {seedreamFail.length}</strong>
              {' · '}
              합계 {results.length}
            </p>
            {seedreamFail.length > 0 && (
              <div className="seedream-run-report__block seedream-run-report__block--fail">
                <div className="seedream-run-report__block-title">실패 ({seedreamFail.length})</div>
                <ul className="seedream-run-report__list">
                  {seedreamFail.map((r) => (
                    <li key={r.angle}>
                      <code>{r.angle}</code>
                      <span className="seedream-run-report__err-msg">
                        {r.error ?? '(오류 메시지 없음)'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {seedreamOk.length > 0 && (
              <div className="seedream-run-report__block seedream-run-report__block--ok">
                <div className="seedream-run-report__block-title">성공 ({seedreamOk.length})</div>
                <ul className="seedream-run-report__list">
                  {seedreamOk.map((r) => (
                    <li key={r.angle}>
                      <code>{r.angle}</code>
                      {(r.imageUrls ?? []).length === 0 ? (
                        <span className="hint"> URL 없음</span>
                      ) : (
                        <span className="seedream-run-report__links">
                          {(r.imageUrls ?? []).map((u, idx) => (
                            <span key={`${r.angle}-${idx}`}>
                              {idx > 0 ? ', ' : ' → '}
                              <a href={u} target="_blank" rel="noreferrer" title={u}>
                                {shortenHttpUrlForDisplay(u)}
                              </a>
                            </span>
                          ))}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <details className="seedream-log-details">
            <summary>저장용 텍스트 로그 (전체)</summary>
            {log ? <pre className="seedream-log">{log}</pre> : null}
          </details>
          <div className="mask-toolbar">
            <button
              type="button"
              className="preset-btn"
              disabled={saveBusy || loading}
              onClick={() => void saveLogToFolder()}
            >
              {saveBusy ? '저장 중…' : '출력 폴더에 로그 저장 (.txt)'}
            </button>
            {autoSave.canSave && results.some((r) => r.ok) && (
              <button
                type="button"
                className="preset-btn"
                disabled={autoSave.busy || loading}
                onClick={() => void saveAllResults()}
              >
                결과 이미지 다시 저장
              </button>
            )}
          </div>
          {saveHint && <p className="meta">{saveHint}</p>}
        </>
      )}
      <SavedList records={autoSave.records} />
    </section>
  )
}

/**
 * 성인 레퍼런스 자동화 — auto-comfy `ImageBatchProcessor` 의 LiveHer 변종 (Alibaba Z-Image Spicy 호출).
 *
 *  - 출력 폴더(고정 readonly): 작업공간의 `paths.adultRefImages`.
 *  - 포즈는 `backend/data/liveher/adult-pose-prompts.json` 에서 로드, 다중 체크박스 선택.
 *  - 각 포즈마다 `seedsPerPose` 개의 이미지를 생성해 `<adultRefImages>/<pose>/` 로 저장.
 *  - 진행률은 `GET /adult-ref-batch/:jobId/status` 폴링 (실행 중 1.5s 간격).
 */
const ADULT_REF_POLL_MS = 1500

export function LiveHerAdultRefPanel({
  presetFields,
  patchPreset,
}: {
  presetFields: LiveHerPresetFields
  patchPreset: PatchPreset
}) {
  const { paths, workspaceReady } = useWorkspace()
  const outputDir = paths?.adultRefImages ?? ''

  const [poses, setPoses] = useState<Record<string, { prompt?: string }>>({})
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [size, setSize] = useState('1024*1536')
  const [seedsPerPose, setSeedsPerPose] = useState(3)
  const [seedMode, setSeedMode] = useState<AdultRefSeedMode>('random')

  const [job, setJob] = useState<AdultRefBatchJob | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [logs, setLogs] = useState<string[]>([])

  const localLog = useCallback((msg: string) => {
    const ts = new Date().toLocaleTimeString()
    setLogs((prev) => [...prev, `[${ts}] ${msg}`])
  }, [])

  // Load pose dictionary.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/api/liveher/data/adult-poses')
        const data = (await res.json()) as Record<string, { prompt?: string }>
        if (!res.ok)
          throw new Error((data as unknown as { error?: string }).error ?? 'load')
        if (cancelled) return
        setPoses(data)
        const initial: Record<string, boolean> = {}
        for (const k of Object.keys(data)) initial[k] = true
        setSelected(initial)
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'pose load failed')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const poseKeys = useMemo(() => Object.keys(poses), [poses])
  const selectedKeys = useMemo(
    () => poseKeys.filter((k) => selected[k]),
    [poseKeys, selected],
  )
  const totalImages = selectedKeys.length * Math.max(1, seedsPerPose)

  function toggleAll(value: boolean) {
    const next: Record<string, boolean> = {}
    for (const k of poseKeys) next[k] = value
    setSelected(next)
  }

  const isLive =
    job?.status === 'running' ||
    job?.status === 'paused' ||
    job?.status === 'pending'

  async function handleStart() {
    if (!workspaceReady || !outputDir) {
      setError('작업 공간(캐릭터·스팟)을 먼저 선택하세요.')
      return
    }
    if (selectedKeys.length === 0) {
      setError('포즈를 하나 이상 선택하세요.')
      return
    }
    setError(null)
    setBusy(true)
    try {
      const { job: created, warning } = await adultRefBatchClient.start({
        characterPrefix: presetFields.characterPrefix ?? '',
        commonSuffix: presetFields.adultPoseExtra ?? '',
        poses: selectedKeys,
        seedsPerPose,
        size,
        outputDir,
        seedMode,
      })
      setJob(created)
      localLog(
        `자동화 시작: ${created.totalPoses}개 포즈 × ${created.seedsPerPose}개 = ${created.totalImages}장 (mode=${created.seedMode})`,
      )
      if (warning) localLog(`주의: ${warning}`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : '시작 실패'
      setError(msg)
      localLog(`시작 실패: ${msg}`)
    } finally {
      setBusy(false)
    }
  }

  async function handlePause() {
    if (!job) return
    try {
      await adultRefBatchClient.pause(job.id)
      localLog('일시정지 요청')
    } catch (e) {
      localLog(`일시정지 실패: ${e instanceof Error ? e.message : e}`)
    }
  }

  async function handleResume() {
    if (!job) return
    try {
      await adultRefBatchClient.resume(job.id)
      localLog('재개 요청')
    } catch (e) {
      localLog(`재개 실패: ${e instanceof Error ? e.message : e}`)
    }
  }

  async function handleStop() {
    if (!job) return
    if (!window.confirm('현재 배치 작업을 중지하시겠습니까?')) return
    try {
      await adultRefBatchClient.stop(job.id)
      localLog('중지 요청')
    } catch (e) {
      localLog(`중지 실패: ${e instanceof Error ? e.message : e}`)
    }
  }

  // Poll while live.
  useEffect(() => {
    if (!job) return
    const live =
      job.status === 'running' ||
      job.status === 'paused' ||
      job.status === 'pending'
    if (!live) return
    const id = setInterval(async () => {
      try {
        const next = await adultRefBatchClient.getStatus(job.id)
        setJob(next)
      } catch (e) {
        console.warn('[adult-ref-batch] poll failed:', e)
      }
    }, ADULT_REF_POLL_MS)
    return () => clearInterval(id)
  }, [job])

  const overallProgress = useMemo(() => {
    if (!job || job.totalImages === 0) return 0
    return Math.min(
      100,
      Math.round((job.currentSeedIndex / job.totalImages) * 100),
    )
  }, [job])

  return (
    <section className="panel">
      <p className="sub panel-intro">
        성인 레퍼런스 자동화 — 선택한 포즈마다 ZIT(Z-Image Spicy)로 N장씩 자동 생성해{' '}
        <code>레퍼런스 성인용 이미지/&lt;포즈&gt;/</code> 로 저장합니다. 캐릭터 접두는
        프리셋과 동기화되며 포즈 프롬프트는{' '}
        <code>backend/data/liveher/adult-pose-prompts.json</code> 에서 관리합니다.
      </p>

      <div className="form" style={{ marginTop: '0.75rem' }}>
        <label className="field">
          <span>출력 폴더 (레퍼런스 성인용 이미지)</span>
          <input
            type="text"
            value={outputDir}
            readOnly
            placeholder="작업 공간 선택 필요"
          />
        </label>

        <label className="field">
          <span>캐릭터 접두 (프리셋 characterPrefix)</span>
          <textarea
            value={presetFields.characterPrefix ?? ''}
            onChange={(e) => patchPreset({ characterPrefix: e.target.value })}
            rows={3}
            disabled={isLive}
          />
        </label>

        <label className="field">
          <span>포즈 공통 접미 (프리셋 adultPoseExtra)</span>
          <textarea
            value={presetFields.adultPoseExtra ?? ''}
            onChange={(e) => patchPreset({ adultPoseExtra: e.target.value })}
            rows={2}
            disabled={isLive}
          />
        </label>

        <div className="field">
          <span>포즈 선택 ({selectedKeys.length}/{poseKeys.length})</span>
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: 4 }}>
            <button
              type="button"
              className="preset-btn"
              onClick={() => toggleAll(true)}
              disabled={isLive}
            >
              전체
            </button>
            <button
              type="button"
              className="preset-btn"
              onClick={() => toggleAll(false)}
              disabled={isLive}
            >
              해제
            </button>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
              gap: '0.3rem',
              marginTop: 6,
            }}
          >
            {poseKeys.map((k) => (
              <label
                key={k}
                title={poses[k]?.prompt ?? ''}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  fontSize: '0.85rem',
                  background: '#14171f',
                  border: '1px solid #2a2f3a',
                  padding: '0.25rem 0.4rem',
                  borderRadius: 6,
                }}
              >
                <input
                  type="checkbox"
                  checked={Boolean(selected[k])}
                  onChange={(e) =>
                    setSelected((prev) => ({ ...prev, [k]: e.target.checked }))
                  }
                  disabled={isLive}
                />
                <code style={{ fontSize: '0.78rem' }}>{k}</code>
              </label>
            ))}
          </div>
        </div>

        <label className="field">
          <span>포즈당 이미지 수 (1–10)</span>
          <input
            type="number"
            min={1}
            max={10}
            value={seedsPerPose}
            onChange={(e) =>
              setSeedsPerPose(Math.max(1, Math.min(10, Number(e.target.value) || 1)))
            }
            disabled={isLive}
          />
        </label>

        <div className="field">
          <span>시드 모드</span>
          <div style={{ display: 'flex', gap: '1rem', marginTop: 4 }}>
            <label>
              <input
                type="radio"
                name="adult-ref-seed-mode"
                checked={seedMode === 'random'}
                onChange={() => setSeedMode('random')}
                disabled={isLive}
              />
              {' 랜덤 (매번 다른 결과)'}
            </label>
            <label>
              <input
                type="radio"
                name="adult-ref-seed-mode"
                checked={seedMode === 'fixed'}
                onChange={() => setSeedMode('fixed')}
                disabled={isLive}
              />
              {' 고정 시드 (재현 가능, 5개 prefix 시드 안에서)'}
            </label>
          </div>
        </div>

        <label className="field">
          <span>크기</span>
          <input
            type="text"
            value={size}
            onChange={(e) => setSize(e.target.value)}
            disabled={isLive}
          />
        </label>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => void handleStart()}
            disabled={busy || isLive || !outputDir || selectedKeys.length === 0}
          >
            {busy ? '시작 중…' : `자동화 시작 (예상 ${totalImages}장)`}
          </button>
          {job?.status === 'running' && (
            <button type="button" onClick={() => void handlePause()}>
              일시정지
            </button>
          )}
          {job?.status === 'paused' && (
            <button type="button" onClick={() => void handleResume()}>
              재개
            </button>
          )}
          {isLive && (
            <button type="button" onClick={() => void handleStop()}>
              중지
            </button>
          )}
        </div>

        {error && <p className="err">{error}</p>}

        {job && (
          <div className="meta" style={{ display: 'grid', gap: 4 }}>
            <div>
              상태: <code>{job.status}</code> · job{' '}
              <code>{job.id.slice(0, 8)}…</code>
            </div>
            <div>
              포즈 진행: <strong>{job.currentPoseIndex}</strong> /{' '}
              <strong>{job.totalPoses}</strong> · 이미지 진행:{' '}
              <strong>{job.currentSeedIndex}</strong> /{' '}
              <strong>{job.totalImages}</strong>
            </div>
            <div>
              전체 진행률: <strong>{overallProgress}%</strong>
            </div>
            {job.error && <div className="err">에러: {job.error}</div>}
          </div>
        )}

        {(logs.length > 0 || (job && job.logs.length > 0)) && (
          <details open style={{ marginTop: '0.5rem' }}>
            <summary>로그</summary>
            <pre
              style={{
                maxHeight: 240,
                overflow: 'auto',
                background: '#0b0b0b',
                color: '#cfcfcf',
                padding: 8,
                fontSize: 11,
                lineHeight: 1.4,
              }}
            >
              {[...logs, ...(job?.logs ?? [])].join('\n')}
            </pre>
          </details>
        )}
      </div>
    </section>
  )
}

function useBrushMask(
  baseNaturalSize: { w: number; h: number } | null,
  brushSize: number,
) {
  const maskRef = useRef<HTMLCanvasElement | null>(null)
  const drawing = useRef(false)

  const paintAt = useCallback(
    (clientX: number, clientY: number, rect: DOMRect) => {
      const canvas = maskRef.current
      if (!canvas || !baseNaturalSize) return
      const sx = canvas.width / rect.width
      const sy = canvas.height / rect.height
      const x = (clientX - rect.left) * sx
      const y = (clientY - rect.top) * sy
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = brushSize * Math.max(sx, sy)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.globalCompositeOperation = 'source-over'
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x, y)
      ctx.stroke()
    },
    [baseNaturalSize, brushSize],
  )

  const clearMask = useCallback(() => {
    const canvas = maskRef.current
    if (!canvas || !baseNaturalSize) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }, [baseNaturalSize])

  useEffect(() => {
    clearMask()
  }, [baseNaturalSize, clearMask])

  const bindPointerHandlers = useCallback(
    (wrapper: HTMLDivElement | null) => {
      if (!wrapper) return
      const down = (ev: PointerEvent) => {
        if (!baseNaturalSize) return
        drawing.current = true
        wrapper.setPointerCapture(ev.pointerId)
        const rect = wrapper.getBoundingClientRect()
        paintAt(ev.clientX, ev.clientY, rect)
      }
      const move = (ev: PointerEvent) => {
        if (!drawing.current || !baseNaturalSize) return
        const rect = wrapper.getBoundingClientRect()
        paintAt(ev.clientX, ev.clientY, rect)
      }
      const up = (ev: PointerEvent) => {
        drawing.current = false
        try {
          wrapper.releasePointerCapture(ev.pointerId)
        } catch {
          /* ignore */
        }
      }
      wrapper.addEventListener('pointerdown', down)
      wrapper.addEventListener('pointermove', move)
      wrapper.addEventListener('pointerup', up)
      wrapper.addEventListener('pointerleave', up)
      return () => {
        wrapper.removeEventListener('pointerdown', down)
        wrapper.removeEventListener('pointermove', move)
        wrapper.removeEventListener('pointerup', up)
        wrapper.removeEventListener('pointerleave', up)
      }
    },
    [baseNaturalSize, paintAt],
  )

  return { maskRef, clearMask, bindPointerHandlers }
}

async function buildInpaintPngBlob(
  base: HTMLImageElement,
  maskCanvas: HTMLCanvasElement,
): Promise<Blob> {
  const w = base.naturalWidth
  const h = base.naturalHeight
  const out = document.createElement('canvas')
  out.width = w
  out.height = h
  const ctx = out.getContext('2d')
  if (!ctx) throw new Error('canvas 2d unsupported')
  ctx.drawImage(base, 0, 0)
  const rgb = ctx.getImageData(0, 0, w, h)

  const scaledMask = document.createElement('canvas')
  scaledMask.width = w
  scaledMask.height = h
  const mctx = scaledMask.getContext('2d')
  if (!mctx) throw new Error('canvas 2d unsupported')
  mctx.drawImage(maskCanvas, 0, 0, maskCanvas.width, maskCanvas.height, 0, 0, w, h)
  const ma = mctx.getImageData(0, 0, w, h)

  for (let i = 0; i < rgb.data.length; i += 4) {
    rgb.data[i + 3] = ma.data[i]
  }
  ctx.putImageData(rgb, 0, 0)

  const blob = await new Promise<Blob | null>((resolve) =>
    out.toBlob((b) => resolve(b), 'image/png'),
  )
  if (!blob) throw new Error('PNG 인코딩 실패')
  return blob
}

type FaceSwapMode = 'manual' | 'auto-single' | 'batch'
const FACESWAP_BATCH_POLL_MS = 2000

/**
 * Face Swap 의 Power Lora Loader (노드 446) 슬롯 편집 UI.
 *
 *  - `loras === undefined` → "워크플로우 기본 LoRA" 모드. 섹션은 readonly 안내만
 *    표시하고, 사용자가 *"커스터마이즈"* 를 누르면 빈 배열로 시작.
 *  - `loras === []`        → "LoRA 모두 비활성 (bypass)".
 *  - 배열의 각 항목       → 한 슬롯 (`lora_N`).
 *
 * 변경 사항은 곧장 `presetFields.faceSwapLoras` 로 반영되므로 PresetPicker 의
 * "현재 설정 저장" 으로 그대로 프리셋에 보존된다.
 */
function FaceSwapLoraEditor({
  loras,
  setLoras,
  loraOptions,
  loaderError,
  loaderLoading,
}: {
  loras: FaceSwapLoraEntry[] | undefined
  setLoras: (next: FaceSwapLoraEntry[] | undefined) => void
  loraOptions: string[]
  loaderError: string | null
  loaderLoading: boolean
}) {
  const isCustom = loras !== undefined
  const items: FaceSwapLoraEntry[] = isCustom ? loras! : []

  function addRow() {
    const next = [...items, { on: true, lora: '', strength: 0.8 } as FaceSwapLoraEntry]
    setLoras(next)
  }
  function removeAt(idx: number) {
    setLoras(items.filter((_, i) => i !== idx))
  }
  function patchAt(idx: number, p: Partial<FaceSwapLoraEntry>) {
    setLoras(items.map((it, i) => (i === idx ? { ...it, ...p } : it)))
  }

  return (
    <fieldset
      className="field"
      style={{
        border: '1px solid #2a2f3a',
        borderRadius: 6,
        padding: '0.6rem',
        gap: '0.4rem',
      }}
    >
      <legend style={{ padding: '0 0.4rem' }}>
        LoRA <span className="hint">(노드 446 / Power Lora Loader)</span>
      </legend>

      {!isCustom ? (
        <div className="meta" style={{ display: 'grid', gap: 4 }}>
          <div>
            현재: <strong>워크플로우 기본 LoRA 사용</strong>
            <span className="hint" style={{ marginLeft: '0.4rem' }}>
              (V2 JSON 의 <code>Instagram Influencer.safetensors @ 0.8</code> 가 그대로 적용됩니다.)
            </span>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setLoras([])}>
              커스터마이즈 (LoRA 끄고 시작)
            </button>
            <button type="button" onClick={addRow}>
              + LoRA 추가하며 커스터마이즈 시작
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: '0.4rem' }}>
          {items.length === 0 ? (
            <div className="meta">
              <em>현재: LoRA 모두 비활성 (bypass)</em>
            </div>
          ) : (
            items.map((it, idx) => (
              <div
                key={idx}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'auto 1fr 90px auto',
                  alignItems: 'center',
                  gap: '0.4rem',
                }}
              >
                <input
                  type="checkbox"
                  checked={it.on !== false}
                  title="이 슬롯을 워크플로우에서 활성화"
                  onChange={(e) => patchAt(idx, { on: e.target.checked })}
                />
                <select
                  value={it.lora}
                  onChange={(e) => patchAt(idx, { lora: e.target.value })}
                >
                  <option value="">— LoRA 파일 선택 —</option>
                  {/* 현재 값이 옵션 목록에 없을 수도 있어서 (인스턴스 변경 직후 등)
                      별도 항목으로 보존. */}
                  {it.lora && !loraOptions.includes(it.lora) && (
                    <option value={it.lora}>{it.lora} (현재 인스턴스에 없음)</option>
                  )}
                  {loraOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.05"
                  value={Number.isFinite(it.strength) ? it.strength : 0.8}
                  onChange={(e) =>
                    patchAt(idx, { strength: Number(e.target.value) })
                  }
                  title="strength"
                />
                <button type="button" onClick={() => removeAt(idx)}>
                  제거
                </button>
              </div>
            ))
          )}
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" onClick={addRow}>
              + LoRA
            </button>
            <button
              type="button"
              onClick={() => setLoras(undefined)}
              title="이 프리셋에서는 LoRA 를 따로 지정하지 않고 워크플로우 기본을 그대로 사용"
            >
              기본값으로 복원 (= undefined)
            </button>
          </div>
          {loraOptions.length === 0 && !loaderLoading && (
            <div className="meta">
              <em>
                선택한 Comfy 인스턴스에서 LoRA 목록을 가져올 수 없습니다.
                {loaderError ? ` (${loaderError})` : ''} 인스턴스 연결 후 다시 시도하세요.
              </em>
            </div>
          )}
          {loaderLoading && (
            <div className="meta">
              <em>LoRA 목록 로딩 중…</em>
            </div>
          )}
        </div>
      )}
    </fieldset>
  )
}

/**
 * Face Swap 패널 — 3 가지 모드.
 *
 *   1. **manual**       : 기존 흐름 (브러시로 직접 마스킹)
 *   2. **auto-single**  : 한 장 업로드 → `face_mask.py` 가 RGBA(얼굴 alpha=0) 생성
 *                         → 사용자 확인 → 그대로 V2 워크플로우 실행
 *   3. **batch**        : 폴더 자동 — 입력 폴더의 모든 이미지에 자동 face-mask + V2.
 *                         포즈 트리(`<input>/<pose>/*.png`) 도 평면(`<input>/*.png`) 도 자동 감지
 *
 * 백엔드:
 *   - `/api/liveher/face-mask/preview`        (auto-single 미리보기)
 *   - `/api/liveher/faceswap/run`             (manual / auto-single 단일 실행)
 *   - `/api/liveher/face-swap-batch/{...}`    (batch)
 */
export function LiveHerFaceSwapPanel({
  presetFields,
  patchPreset,
  saveFolderBase,
}: {
  presetFields: LiveHerPresetFields
  patchPreset: PatchPreset
  saveFolderBase: string
}) {
  const { paths } = useWorkspace()

  const [mode, setMode] = useState<FaceSwapMode>('manual')

  // ── shared (Comfy 인스턴스 / autoStopPod / extraPrefix / seed) ───────────────
  const [instances, setInstances] = useState<ComfyInstanceInfo[]>([])
  const [instanceId, setInstanceId] = useState<string>('')
  const [autoStopPod, setAutoStopPod] = useState(false)
  const [seed, setSeed] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const list = await comfyClient.getInstances()
        if (cancelled) return
        setInstances(list)
        if (list.length > 0) setInstanceId((prev) => prev || list[0].id)
      } catch {
        /* ignore — single-instance fallback */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])
  const selectedInstance = instances.find((i) => i.id === instanceId) ?? null
  const podStopAvailable = Boolean(selectedInstance?.podId)

  // ── LoRA 선택 (Power Lora Loader 노드 446 패치) ──────────────────────────────
  // - presetFields.faceSwapLoras 가 undefined 면 워크플로우 기본 LoRA 그대로 사용.
  // - 사용자가 행을 추가/수정한 순간부터 배열로 바뀌어 백엔드로 전송됨.
  const presetLoras = presetFields.faceSwapLoras
  const loras: FaceSwapLoraEntry[] | undefined = presetLoras
  const setLoras = useCallback(
    (next: FaceSwapLoraEntry[] | undefined) => {
      patchPreset({ faceSwapLoras: next })
    },
    [patchPreset],
  )

  const [loraOptions, setLoraOptions] = useState<string[]>([])
  const [loraOptionsError, setLoraOptionsError] = useState<string | null>(null)
  const [loraOptionsLoading, setLoraOptionsLoading] = useState(false)
  useEffect(() => {
    let cancelled = false
    void (async () => {
      setLoraOptionsLoading(true)
      setLoraOptionsError(null)
      try {
        const list = await comfyClient.getLoras(instanceId || undefined)
        if (!cancelled) setLoraOptions(list)
      } catch (e) {
        if (!cancelled)
          setLoraOptionsError(e instanceof Error ? e.message : 'failed')
      } finally {
        if (!cancelled) setLoraOptionsLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [instanceId])

  // 백엔드로 보낼 때 사용할 정규화된 배열. presetLoras 가 undefined 면 그대로
  // undefined (= 워크플로우 기본 유지).
  const normalizedLoras = useMemo<FaceSwapLoraEntry[] | undefined>(() => {
    if (presetLoras === undefined) return undefined
    return presetLoras
      .filter((l) => typeof l.lora === 'string' && l.lora.trim() !== '')
      .map((l) => ({
        on: l.on !== false,
        lora: l.lora.trim(),
        strength:
          typeof l.strength === 'number' && Number.isFinite(l.strength)
            ? l.strength
            : 1.0,
      }))
  }, [presetLoras])

  // ── face-mask backend availability (gates auto-single & batch buttons) ─────
  const [fmAvail, setFmAvail] = useState<FaceMaskAvailability | null>(null)
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const a = await faceMaskClient.availability()
        if (!cancelled) setFmAvail(a)
      } catch (e) {
        if (!cancelled)
          setFmAvail({
            available: false,
            reason: e instanceof Error ? e.message : 'check failed',
            pythonBin: null,
          })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // ── manual + auto-single 공통 (단일 이미지 작업 흐름) ───────────────────────
  const [baseSrc, setBaseSrc] = useState<string | null>(null)
  const baseImgRef = useRef<HTMLImageElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const [brushSize, setBrushSize] = useState(28)
  const [loading, setLoading] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [savedPath, setSavedPath] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const autoSave = useAutoSave(saveFolderBase, presetFields.autoSaveToFolder ?? true)
  const { maskRef, clearMask, bindPointerHandlers } = useBrushMask(natural, brushSize)

  // auto-single 전용 — face-mask 결과 RGBA blob (그대로 V2 로 보냄).
  const [autoMaskedBlob, setAutoMaskedBlob] = useState<Blob | null>(null)
  const [autoMaskedUrl, setAutoMaskedUrl] = useState<string | null>(null)
  const [autoFaceMissed, setAutoFaceMissed] = useState(false)
  const [autoSoft, setAutoSoft] = useState(false)
  const [autoMaskBusy, setAutoMaskBusy] = useState(false)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  // revoke object URLs on cleanup
  useEffect(() => {
    return () => {
      if (autoMaskedUrl) URL.revokeObjectURL(autoMaskedUrl)
    }
  }, [autoMaskedUrl])

  useEffect(() => {
    const el = wrapRef.current
    if (!el || mode !== 'manual') return
    return bindPointerHandlers(el)
  }, [bindPointerHandlers, mode])

  function resetSingleState() {
    setBaseSrc(null)
    setNatural(null)
    setPreviewUrl(null)
    setError(null)
    setSavedPath(null)
    setSaveError(null)
    if (autoMaskedUrl) URL.revokeObjectURL(autoMaskedUrl)
    setAutoMaskedBlob(null)
    setAutoMaskedUrl(null)
    setAutoFaceMissed(false)
    setPendingFile(null)
  }

  function onPickFile(f: File | null) {
    resetSingleState()
    if (!f) return
    setPendingFile(f)
    setBaseSrc(URL.createObjectURL(f))
  }

  function onImgLoad() {
    const img = baseImgRef.current
    if (!img) return
    setNatural({ w: img.naturalWidth, h: img.naturalHeight })
  }

  async function runAutoMaskPreview() {
    if (!pendingFile) {
      setError('이미지를 먼저 선택하세요.')
      return
    }
    setError(null)
    setAutoMaskBusy(true)
    try {
      const result = await faceMaskClient.preview(pendingFile, autoSoft)
      if (autoMaskedUrl) URL.revokeObjectURL(autoMaskedUrl)
      setAutoMaskedBlob(result.blob)
      setAutoMaskedUrl(result.objectUrl)
      setAutoFaceMissed(result.faceMissed)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'face-mask 실패')
    } finally {
      setAutoMaskBusy(false)
    }
  }

  async function runSwap(blobOverride?: Blob) {
    setError(null)
    setPreviewUrl(null)
    setSavedPath(null)
    setSaveError(null)
    setLoading(true)
    try {
      let blob: Blob
      if (blobOverride) {
        blob = blobOverride
      } else {
        const img = baseImgRef.current
        const maskCanvas = maskRef.current
        if (!img || !maskCanvas || !natural)
          throw new Error('이미지를 불러오고 마스크를 칠하세요')
        blob = await buildInpaintPngBlob(img, maskCanvas)
      }

      const fd = new FormData()
      fd.append('image', blob, 'liveher_inpaint.png')
      if (presetFields.characterPrefix?.trim())
        fd.append('characterPrefix', presetFields.characterPrefix.trim())
      if (presetFields.faceSwapExtraPrefix?.trim())
        fd.append('extraPrefix', presetFields.faceSwapExtraPrefix.trim())
      if (seed.trim() !== '') fd.append('seed', seed.trim())
      if (instanceId) fd.append('instanceId', instanceId)
      if (autoStopPod && podStopAvailable) fd.append('autoStopPod', 'true')
      if (autoSave.active && saveFolderBase.trim())
        fd.append('outputFolder', saveFolderBase.trim())
      // multipart 라 JSON.stringify 로 보내고 라우트에서 다시 파싱.
      if (normalizedLoras !== undefined)
        fd.append('loras', JSON.stringify(normalizedLoras))

      const res = await fetch('/api/liveher/faceswap/run', {
        method: 'POST',
        body: fd,
      })
      const data = (await res.json()) as {
        error?: string
        previewUrl?: string
        warning?: string
        savedPath?: string
        saveError?: string
      }
      if (!res.ok) throw new Error(data.error ?? res.statusText)
      if (data.previewUrl) setPreviewUrl(data.previewUrl)
      if (data.warning) setError(data.warning)
      if (data.savedPath) setSavedPath(data.savedPath)
      if (data.saveError) setSaveError(data.saveError)
    } catch (e) {
      setError(e instanceof Error ? e.message : '실패')
    } finally {
      setLoading(false)
    }
  }

  async function saveCurrentPreview() {
    if (!previewUrl) return
    if (!saveFolderBase.trim()) {
      setSaveError('저장 폴더가 없습니다. 작업 공간을 선택하세요.')
      return
    }
    const absUrl =
      typeof window !== 'undefined'
        ? new URL(previewUrl, window.location.origin).toString()
        : previewUrl
    const ts = timestampSlug()
    const rec = await autoSave.saveOne({
      url: absUrl,
      defaultBase: `faceswap-${ts}`,
    })
    if (rec.path) setSavedPath(rec.path)
    if (rec.error) setSaveError(rec.error)
  }

  // ── batch 모드 상태 ────────────────────────────────────────────────────────
  // workspace paths defaults: input = adultRefImages (성인 레퍼런스 결과),
  // output = imageAdult/FaceSwap (다음 단계 영상화에서 사용).
  // useState lazy init 으로 마운트 시 paths 가 이미 있으면 즉시 채우고, 이후
  // workspace 가 갈리면 previous-prop 비교로 1회만 prefill (사용자가 직접
  // 수정한 값은 보존).
  const [batchInputDir, setBatchInputDir] = useState<string>(
    () => paths?.adultRefImages ?? '',
  )
  const [batchOutputDir, setBatchOutputDir] = useState<string>(() =>
    paths
      ? `${paths.imageAdult.replace(/[\\/]+$/, '')}/FaceSwap`
      : '',
  )
  const [prevPaths, setPrevPaths] = useState(paths)
  if (paths !== prevPaths) {
    setPrevPaths(paths)
    if (paths) {
      setBatchInputDir((prev) => prev || paths.adultRefImages)
      setBatchOutputDir(
        (prev) =>
          prev || `${paths.imageAdult.replace(/[\\/]+$/, '')}/FaceSwap`,
      )
    }
  }
  const [batchSoft, setBatchSoft] = useState(false)
  const [chunkSize, setChunkSize] = useState(8)
  const [seedsPerImage, setSeedsPerImage] = useState(1)
  const [saveMaskedImages, setSaveMaskedImages] = useState(true)
  const [batchJob, setBatchJob] = useState<FaceSwapBatchJob | null>(null)
  const [batchBusy, setBatchBusy] = useState(false)

  const batchLive = useMemo(
    () =>
      Boolean(batchJob) &&
      (batchJob!.status === 'running' ||
        batchJob!.status === 'paused' ||
        batchJob!.status === 'pending'),
    [batchJob],
  )

  useEffect(() => {
    if (!batchJob || !batchLive) return
    const id = setInterval(async () => {
      try {
        const next = await faceSwapBatchClient.getStatus(batchJob.id)
        setBatchJob(next)
      } catch (e) {
        console.warn('[face-swap-batch] poll failed:', e)
      }
    }, FACESWAP_BATCH_POLL_MS)
    return () => clearInterval(id)
  }, [batchJob, batchLive])

  async function startBatch() {
    setError(null)
    if (!batchInputDir.trim() || !batchOutputDir.trim()) {
      setError('입력/출력 폴더를 입력하세요')
      return
    }
    setBatchBusy(true)
    try {
      const job = await faceSwapBatchClient.start({
        inputDir: batchInputDir.trim(),
        outputDir: batchOutputDir.trim(),
        characterPrefix: presetFields.characterPrefix?.trim() ?? '',
        extraPrefix: presetFields.faceSwapExtraPrefix?.trim() ?? '',
        seed: seed.trim() !== '' && Number.isFinite(Number(seed)) ? Number(seed) : null,
        soft: batchSoft,
        instanceId: instanceId || null,
        autoStopPod: autoStopPod && podStopAvailable,
        chunkSize,
        seedsPerImage,
        loras: normalizedLoras,
        saveMaskedImages,
      })
      setBatchJob(job)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'batch start failed')
    } finally {
      setBatchBusy(false)
    }
  }

  async function pauseBatch() {
    if (!batchJob) return
    try {
      await faceSwapBatchClient.pause(batchJob.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'pause failed')
    }
  }
  async function resumeBatch() {
    if (!batchJob) return
    try {
      await faceSwapBatchClient.resume(batchJob.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'resume failed')
    }
  }
  async function stopBatch() {
    if (!batchJob) return
    if (!window.confirm('현재 배치 작업을 중지하시겠습니까?')) return
    try {
      await faceSwapBatchClient.stop(batchJob.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'stop failed')
    }
  }

  const batchProgress = useMemo(() => {
    if (!batchJob || batchJob.totalImages === 0) return 0
    return Math.min(
      100,
      Math.round((batchJob.doneImages / batchJob.totalImages) * 100),
    )
  }, [batchJob])

  // ── render ─────────────────────────────────────────────────────────────────
  return (
    <section className="panel">
      <p className="sub panel-intro">
        Moody V2 인페인트 워크플로우(API JSON) + <code>facemask/face_mask.py</code>(YOLOv8+SAM)
        를 결합한 Face Swap. 모드를 선택해주세요. RunPod 프록시 URL을 헤더 패널에 등록하면 작업 후 Pod 자동 종료가 가능합니다.
      </p>

      <div
        className="field"
        style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}
      >
        <span style={{ marginRight: '0.4rem' }}>모드:</span>
        {(
          [
            { id: 'manual', label: '수동 브러시' },
            { id: 'auto-single', label: '단일 자동 (face-mask)' },
            { id: 'batch', label: '폴더 배치 (face-mask + V2)' },
          ] as { id: FaceSwapMode; label: string }[]
        ).map((opt) => (
          <label
            key={opt.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.3rem',
              padding: '0.2rem 0.5rem',
              border: '1px solid #2a2f3a',
              borderRadius: 6,
              background: mode === opt.id ? '#1c2030' : '#14171f',
              cursor: 'pointer',
            }}
          >
            <input
              type="radio"
              name="faceswap-mode"
              value={opt.id}
              checked={mode === opt.id}
              onChange={() => setMode(opt.id)}
            />
            <span>{opt.label}</span>
          </label>
        ))}
      </div>

      {fmAvail && !fmAvail.available && mode !== 'manual' && (
        <p className="err">
          face_mask.py 사용 불가: {fmAvail.reason ?? 'unknown'} · 백엔드의 <code>FACEMASK_PYTHON_BIN</code> 환경 변수와 facemask/ 의존성 설치를 확인하세요.
        </p>
      )}

      {/* ── 공통 입력 ─────────────────────────────────────────────────────── */}
      {instances.length > 0 && (
        <label className="field">
          <span>Comfy 인스턴스</span>
          <select value={instanceId} onChange={(e) => setInstanceId(e.target.value)}>
            {instances.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} ({i.id}){i.podId ? ` · pod ${i.podId}` : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      <label
        className="field"
        style={{ flexDirection: 'row', alignItems: 'center', gap: '0.4rem' }}
      >
        <input
          type="checkbox"
          checked={autoStopPod}
          onChange={(e) => setAutoStopPod(e.target.checked)}
          disabled={!podStopAvailable}
        />
        <span>
          작업 완료 후 RunPod 자동 종료
          {!podStopAvailable && (
            <em style={{ marginLeft: '0.4rem', color: '#9aa4b2' }}>
              (선택한 인스턴스가 RunPod 프록시 URL이 아니거나 등록 인스턴스 없음)
            </em>
          )}
        </span>
      </label>
      <label className="field">
        <span>캐릭터 접두 (프리셋 characterPrefix)</span>
        <textarea
          value={presetFields.characterPrefix ?? ''}
          onChange={(e) => patchPreset({ characterPrefix: e.target.value })}
          rows={3}
          placeholder="이 캐릭터의 정체성·외모 묘사. V2 워크플로우 prompt 노드의 가장 앞에 prepend 됩니다."
        />
      </label>
      <label className="field">
        <span>
          추가 접두 (프리셋 faceSwapExtraPrefix) — 서버에서{' '}
          <code>DEFAULT_FACE_SWAP_PREFIX → characterPrefix → 이 라인 → 워크플로우 default</code>{' '}
          순으로 합침
        </span>
        <textarea
          value={presetFields.faceSwapExtraPrefix ?? ''}
          onChange={(e) => patchPreset({ faceSwapExtraPrefix: e.target.value })}
          rows={2}
        />
      </label>
      <label className="field">
        <span>시드 (선택)</span>
        <input type="text" value={seed} onChange={(e) => setSeed(e.target.value)} />
      </label>

      <FaceSwapLoraEditor
        loras={loras}
        setLoras={setLoras}
        loraOptions={loraOptions}
        loaderError={loraOptionsError}
        loaderLoading={loraOptionsLoading}
      />

      {/* ── 모드별 영역 ───────────────────────────────────────────────────── */}
      {mode !== 'batch' && (
        <>
          <label className="field">
            <span>베이스 이미지</span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => onPickFile(e.target.files?.[0] ?? null)}
            />
          </label>
        </>
      )}

      {mode === 'manual' && baseSrc && natural && (
        <>
          <label className="field">
            <span>브러시 크기</span>
            <input
              type="range"
              min={4}
              max={120}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
            />
          </label>
          <div className="mask-toolbar">
            <button type="button" onClick={() => clearMask()}>
              마스크 지우기
            </button>
          </div>
          <div
            ref={wrapRef}
            className="mask-stage"
            style={{ position: 'relative', maxWidth: '100%', touchAction: 'none' }}
          >
            <img
              ref={baseImgRef}
              src={baseSrc}
              alt="base"
              onLoad={onImgLoad}
              className="mask-base-img"
            />
            <canvas
              ref={maskRef}
              width={natural.w}
              height={natural.h}
              className="mask-overlay-canvas"
            />
          </div>
          <p className="hint tiny">
            흰색으로 칠한 영역이 인페인트(교체) 영역입니다. 출력 알파는 빨 채널 기준입니다.
          </p>
          <button
            type="button"
            disabled={loading || !natural}
            onClick={() => void runSwap()}
          >
            {loading ? 'Comfy 실행 중…' : 'Face swap 실행'}
          </button>
        </>
      )}

      {mode === 'auto-single' && (
        <>
          <label
            className="field"
            style={{ flexDirection: 'row', alignItems: 'center', gap: '0.4rem' }}
          >
            <input
              type="checkbox"
              checked={autoSoft}
              onChange={(e) => setAutoSoft(e.target.checked)}
            />
            <span>소프트 마스크 (경계 부드럽게)</span>
          </label>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={
                autoMaskBusy ||
                !pendingFile ||
                (fmAvail?.available === false)
              }
              onClick={() => void runAutoMaskPreview()}
            >
              {autoMaskBusy ? 'face-mask 실행 중…' : '1️⃣ 얼굴 자동 마스크 미리보기'}
            </button>
            <button
              type="button"
              disabled={loading || !autoMaskedBlob}
              onClick={() =>
                void runSwap(autoMaskedBlob ?? undefined)
              }
            >
              {loading ? 'Comfy 실행 중…' : '2️⃣ 그대로 Face Swap'}
            </button>
          </div>
          {autoMaskedUrl && (
            <figure className="result">
              <img
                src={autoMaskedUrl}
                alt="face-mask preview"
                style={{
                  background:
                    'repeating-conic-gradient(#222 0% 25%, #333 0% 50%) 50% / 16px 16px',
                  maxWidth: 480,
                }}
              />
              <figcaption>
                <a href={autoMaskedUrl} target="_blank" rel="noreferrer">
                  RGBA 미리보기 (얼굴 alpha=0)
                </a>
                {autoFaceMissed && (
                  <span style={{ marginLeft: '0.5rem', color: '#f59e0b' }}>
                    ⚠ 얼굴이 검출되지 않았습니다 — V2 결과가 의도대로 안 나올 수 있어요.
                  </span>
                )}
              </figcaption>
            </figure>
          )}
        </>
      )}

      {mode === 'batch' && (
        <>
          <label className="field">
            <span>입력 폴더 (포즈 트리 또는 평면 자동 감지)</span>
            <input
              type="text"
              value={batchInputDir}
              onChange={(e) => setBatchInputDir(e.target.value)}
              placeholder={paths?.adultRefImages ?? '예: D:/.../레퍼런스 성인용 이미지'}
              disabled={batchLive}
            />
          </label>
          <label className="field">
            <span>출력 폴더</span>
            <input
              type="text"
              value={batchOutputDir}
              onChange={(e) => setBatchOutputDir(e.target.value)}
              placeholder={
                paths
                  ? `${paths.imageAdult}/FaceSwap`
                  : '예: D:/.../성인용 이미지/FaceSwap'
              }
              disabled={batchLive}
            />
          </label>
          <label
            className="field"
            style={{ flexDirection: 'row', alignItems: 'center', gap: '0.4rem' }}
          >
            <input
              type="checkbox"
              checked={batchSoft}
              onChange={(e) => setBatchSoft(e.target.checked)}
              disabled={batchLive}
            />
            <span>소프트 마스크</span>
          </label>
          <label className="field">
            <span>face-mask chunk 크기 (1–32) — 한 chunk = python 1회 실행 + SAM 1회 로드</span>
            <input
              type="number"
              min={1}
              max={32}
              value={chunkSize}
              onChange={(e) =>
                setChunkSize(Math.max(1, Math.min(32, Number(e.target.value) || 1)))
              }
              disabled={batchLive}
            />
          </label>
          <label className="field">
            <span>
              입력당 출력 수 (1–6) — face-mask 1회 재사용 + V2 워크플로우 N회 호출.
              {seed.trim() === '' ? ' 매 호출 새 랜덤 시드.' : ' 입력 시드 + (0..N-1).'}
            </span>
            <input
              type="number"
              min={1}
              max={6}
              value={seedsPerImage}
              onChange={(e) =>
                setSeedsPerImage(
                  Math.max(1, Math.min(6, Number(e.target.value) || 1)),
                )
              }
              disabled={batchLive}
            />
          </label>
          <label
            className="field"
            style={{ flexDirection: 'row', alignItems: 'center', gap: '0.4rem' }}
          >
            <input
              type="checkbox"
              checked={saveMaskedImages}
              onChange={(e) => setSaveMaskedImages(e.target.checked)}
              disabled={batchLive}
            />
            <span>
              마스킹 PNG 도 저장
              <span className="hint" style={{ marginLeft: '0.4rem' }}>
                (<code>{batchOutputDir.trim() || '<출력 폴더>'}/_mask/&lt;그룹&gt;/&lt;파일&gt;__mask.png</code> 에 RGBA 사본)
              </span>
            </span>
          </label>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={
                batchBusy ||
                batchLive ||
                !batchInputDir.trim() ||
                !batchOutputDir.trim() ||
                fmAvail?.available === false
              }
              onClick={() => void startBatch()}
            >
              {batchBusy ? '시작 중…' : '자동화 시작'}
            </button>
            {batchJob?.status === 'running' && (
              <button type="button" onClick={() => void pauseBatch()}>
                일시정지
              </button>
            )}
            {batchJob?.status === 'paused' && (
              <button type="button" onClick={() => void resumeBatch()}>
                재개
              </button>
            )}
            {batchLive && (
              <button type="button" onClick={() => void stopBatch()}>
                중지
              </button>
            )}
          </div>

          {batchJob && (
            <div className="meta" style={{ display: 'grid', gap: 4 }}>
              <div>
                상태: <code>{batchJob.status}</code> · job{' '}
                <code>{batchJob.id.slice(0, 8)}…</code>
              </div>
              <div>
                그룹: {batchJob.groups.join(', ') || '—'} · 입력 진행:{' '}
                <strong>{batchJob.doneImages}</strong> /{' '}
                <strong>{batchJob.totalImages}</strong>
                {batchJob.seedsPerImage > 1 && batchJob.currentImageSeedIndex > 0 && (
                  <>
                    {' '}
                    · 현재 입력 seed{' '}
                    <strong>
                      {batchJob.currentImageSeedIndex}/{batchJob.seedsPerImage}
                    </strong>
                  </>
                )}
              </div>
              <div>
                저장 <strong>{batchJob.savedImages}</strong>
                {batchJob.totalOutputs > 0 && (
                  <>
                    {' '}/ <strong>{batchJob.totalOutputs}</strong> V2 출력
                  </>
                )}
                {' '}· 얼굴 미감지{' '}
                <strong>{batchJob.faceMissedImages}</strong> · 실패{' '}
                <strong>{batchJob.failedImages}</strong>
                {batchJob.saveMaskedImages && (
                  <>
                    {' '}· 마스크 저장 <strong>{batchJob.savedMaskedImages}</strong>
                  </>
                )}
              </div>
              <div>
                전체 진행률: <strong>{batchProgress}%</strong>
              </div>
              {batchJob.error && <div className="err">에러: {batchJob.error}</div>}
            </div>
          )}

          {batchJob && batchJob.logs.length > 0 && (
            <details open style={{ marginTop: '0.5rem' }}>
              <summary>로그</summary>
              <pre
                style={{
                  maxHeight: 240,
                  overflow: 'auto',
                  background: '#0b0b0b',
                  color: '#cfcfcf',
                  padding: 8,
                  fontSize: 11,
                  lineHeight: 1.4,
                }}
              >
                {batchJob.logs.join('\n')}
              </pre>
            </details>
          )}
        </>
      )}

      {error && <p className="err">{error}</p>}

      {mode !== 'batch' && (
        <>
          <AutoSaveBanner
            canSave={autoSave.canSave}
            active={autoSave.active}
            busy={autoSave.busy}
            folderDisplay={saveFolderBase}
          />
          {previewUrl && (
            <figure className="result">
              <img src={previewUrl} alt="comfy out" />
              <figcaption>
                <a href={previewUrl} target="_blank" rel="noreferrer">
                  미리보기 (프록시)
                </a>
                {autoSave.canSave && (
                  <button
                    type="button"
                    className="preset-btn"
                    disabled={autoSave.busy || loading}
                    onClick={() => void saveCurrentPreview()}
                    style={{ marginLeft: '0.5rem' }}
                  >
                    이 결과 저장
                  </button>
                )}
              </figcaption>
            </figure>
          )}
          {savedPath && (
            <p className="meta">
              저장됨: <code>{savedPath}</code>
            </p>
          )}
          {saveError && <p className="err">자동 저장 실패: {saveError}</p>}
          <SavedList records={autoSave.records} />
        </>
      )}
    </section>
  )
}
