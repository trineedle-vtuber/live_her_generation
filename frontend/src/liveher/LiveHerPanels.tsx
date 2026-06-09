import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LiveHerPresetFields } from '../types/characterPreset'
import { liveherClient } from '../api/liveherClient'
import {
  adultRefBatchClient,
  type AdultRefBatchJob,
  type AdultRefSeedMode,
  type AdultRefStartParams,
} from '../api/adultRefBatchClient'
import { faceMaskClient, type FaceMaskAvailability } from '../api/faceMaskClient'
import {
  faceSwapBatchClient,
  type FaceSwapBatchJob,
  type FaceSwapBatchStartParams,
} from '../api/faceSwapBatchClient'
import { useWorkspace } from '../context/WorkspaceContext'
import { useLiveHerActivity, formatActivityWorkspaceLabel } from '../context/LiveHerActivityContext'
import { FACE_SWAP_SEEDREAM_PROMPT_DEFAULT } from './faceSwapDefaults'
import { datasetAngleKeyToSubfolder } from './datasetAngleSubfolder'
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
  const { character, spot } = useWorkspace()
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

  const { setActivity } = useLiveHerActivity()
  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (loading) {
      setActivity('zitBase', {
        title: 'ZIT 이미지 생성',
        phase: 'running',
        done: progress.done,
        total: progress.total,
        ...ws,
      })
      return
    }
    if (progress.total > 0) {
      setActivity('zitBase', {
        title: 'ZIT 이미지 생성',
        phase: 'done',
        done: progress.done,
        total: progress.total,
        ...ws,
      })
    } else {
      setActivity('zitBase', null)
    }
  }, [loading, progress.done, progress.total, character, spot, setActivity])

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

  type SeedreamQueuedPayload = {
    file: File
    angles: string[]
    prefix: string
    autoSaveToFolder: boolean
  }

  const seedreamQueueRef = useRef<SeedreamQueuedPayload[]>([])
  /** 로딩 표시였다가 false 가 된 한 번만 다음 큐를 꺼냅니다 (콜백 참조 변경으로 중복 실행 방지). */
  const seedreamWasLoadingRef = useRef(false)
  /** `setLoading(true)` 렌더 전 동시 클릭으로 이중 시작되는 것 방지 */
  const seedreamDirectRunLockRef = useRef(false)
  const [seedreamPendingCount, setSeedreamPendingCount] = useState(0)

  const { character, spot } = useWorkspace()
  const { setActivity } = useLiveHerActivity()
  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (loading) {
      setActivity('seedream', {
        title: '각도 배치',
        phase: 'running',
        detail:
          seedreamPendingCount > 0
            ? `대기열 ${seedreamPendingCount}건`
            : undefined,
        ...ws,
      })
      return
    }
    if (results.length > 0) {
      const ok = results.filter((r) => r.ok).length
      const q =
        seedreamPendingCount > 0 ? ` · 대기 ${seedreamPendingCount}건` : ''
      setActivity('seedream', {
        title: 'SeeDream 데이터셋',
        phase: 'done',
        done: ok,
        total: results.length,
        detail: `성공 ${ok}/${results.length}${q}`,
        ...ws,
      })
    } else {
      setActivity('seedream', null)
    }
  }, [
    loading,
    results,
    seedreamPendingCount,
    character,
    spot,
    setActivity,
  ])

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

  const runSeedreamBatchPayload = useCallback(
    async (payload: SeedreamQueuedPayload) => {
      setError(null)
      setLog('')
      setResults([])
      autoSave.reset()
      setLoading(true)
      try {
        const fd = new FormData()
        fd.append('image', payload.file)
        fd.append('angles', JSON.stringify(payload.angles))
        fd.append('prefix', payload.prefix)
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

        if (payload.autoSaveToFolder && autoSave.canSave) {
          const ts = timestampSlug()
          const items: Array<{
            url: string
            subfolder: string
            defaultBase: string
          }> = []
          for (const r of list) {
            if (!r.ok) continue
            const angleSafe = r.angle.replace(/[\\/]/g, '_')
            const subfolder = datasetAngleKeyToSubfolder(r.angle)
            const urls = r.imageUrls ?? []
            urls.forEach((url, idx) => {
              items.push({
                url,
                subfolder,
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
    },
    [autoSave],
  )

  const runSeedreamRef = useRef(runSeedreamBatchPayload)
  useEffect(() => {
    runSeedreamRef.current = runSeedreamBatchPayload
  }, [runSeedreamBatchPayload])

  /** 실행 중에는 요청 스냅샷만 큐에 넣어 순차 처리합니다. */
  async function requestSeedreamBatch() {
    setError(null)
    if (!file) {
      setError('참조 이미지를 선택하세요')
      return
    }
    const angles = angleKeys.filter((k) => selected[k])
    if (angles.length < 1) {
      setError('각도를 하나 이상 선택하세요')
      return
    }
    const payload: SeedreamQueuedPayload = {
      file,
      angles,
      prefix: presetFields.seedreamExtraPrefix ?? '',
      autoSaveToFolder: presetFields.autoSaveToFolder ?? true,
    }
    const busyGate = loading || seedreamDirectRunLockRef.current
    if (busyGate) {
      seedreamQueueRef.current.push(payload)
      setSeedreamPendingCount(seedreamQueueRef.current.length)
      return
    }
    seedreamDirectRunLockRef.current = true
    try {
      await runSeedreamBatchPayload(payload)
    } finally {
      seedreamDirectRunLockRef.current = false
    }
  }

  useEffect(() => {
    if (loading) {
      seedreamWasLoadingRef.current = true
      return
    }
    if (!seedreamWasLoadingRef.current) return
    seedreamWasLoadingRef.current = false

    const next = seedreamQueueRef.current.shift()
    setSeedreamPendingCount(seedreamQueueRef.current.length)
    if (next) void runSeedreamRef.current(next)
  }, [loading])

  async function saveAllResults() {
    if (results.length === 0) return
    const ts = timestampSlug()
    const items: Array<{
      url: string
      subfolder: string
      defaultBase: string
    }> = []
    for (const r of results) {
      if (!r.ok) continue
      const angleSafe = r.angle.replace(/[\\/]/g, '_')
      const subfolder = datasetAngleKeyToSubfolder(r.angle)
      const urls = r.imageUrls ?? []
      urls.forEach((url, idx) => {
        items.push({
          url,
          subfolder,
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
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          type="button"
          disabled={!file || angleKeys.filter((k) => selected[k]).length < 1}
          onClick={() => void requestSeedreamBatch()}
        >
          {loading
            ? seedreamPendingCount > 0
              ? `생성 중… (대기 ${seedreamPendingCount}건)`
              : '생성 중…'
            : '선택 각도 배치 실행'}
        </button>
        {seedreamPendingCount > 0 && !loading && (
          <span className="meta">
            순차 실행 대기: <strong>{seedreamPendingCount}</strong>건
          </span>
        )}
      </div>
      <AutoSaveBanner
        canSave={autoSave.canSave}
        active={autoSave.active}
        busy={autoSave.busy}
        folderDisplay={saveFolderBase}
        extraHint="로라 제작용 이미지셋 아래 front / side / back 폴더에 각도에 맞게 저장"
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
  const { paths, workspaceReady, character, spot } = useWorkspace()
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

  const pendingRef = useRef<AdultRefStartParams[]>([])
  const wasLiveJobRef = useRef(false)
  const adultRefIdleRunLockRef = useRef(false)
  const [pendingCount, setPendingCount] = useState(0)

  function adultRefJobIsLive(j: AdultRefBatchJob | null): boolean {
    return (
      !!j &&
      (j.status === 'running' || j.status === 'paused' || j.status === 'pending')
    )
  }

  const isLive =
    job?.status === 'running' ||
    job?.status === 'paused' ||
    job?.status === 'pending'

  function buildAdultRefPayload(): AdultRefStartParams | null {
    if (!workspaceReady || !outputDir) {
      setError('작업 공간(캐릭터·스팟)을 먼저 선택하세요.')
      return null
    }
    if (selectedKeys.length === 0) {
      setError('포즈를 하나 이상 선택하세요.')
      return null
    }
    return {
      characterPrefix: presetFields.characterPrefix ?? '',
      commonSuffix: presetFields.adultPoseExtra ?? '',
      poses: [...selectedKeys],
      seedsPerPose,
      size,
      outputDir,
      seedMode,
    }
  }

  const invokeAdultRefStart = useCallback(async (payload: AdultRefStartParams) => {
    const appendLine = (msg: string) => {
      const ts = new Date().toLocaleTimeString()
      setLogs((prev) => [...prev, `[${ts}] ${msg}`])
    }
    setBusy(true)
    try {
      const { job: created, warning } = await adultRefBatchClient.start(payload)
      setJob(created)
      appendLine(
        `자동화 시작: ${created.totalPoses}개 포즈 × ${created.seedsPerPose}개 = ${created.totalImages}장 (mode=${created.seedMode})`,
      )
      if (warning) appendLine(`주의: ${warning}`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : '시작 실패'
      setError(msg)
      appendLine(`시작 실패: ${msg}`)
    } finally {
      setBusy(false)
    }
  }, [])

  async function handleStart() {
    const payload = buildAdultRefPayload()
    if (!payload) return
    setError(null)

    const liveNow = adultRefJobIsLive(job)
    if (liveNow || busy) {
      pendingRef.current.push(payload)
      const n = pendingRef.current.length
      setPendingCount(n)
      localLog(`대기열에 추가 (총 ${n}건)`)
      return
    }
    if (adultRefIdleRunLockRef.current) {
      pendingRef.current.push(payload)
      const n = pendingRef.current.length
      setPendingCount(n)
      localLog(`대기열에 추가 (총 ${n}건)`)
      return
    }

    adultRefIdleRunLockRef.current = true
    try {
      await invokeAdultRefStart(payload)
    } finally {
      adultRefIdleRunLockRef.current = false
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

  useEffect(() => {
    const live = adultRefJobIsLive(job)
    if (live) {
      wasLiveJobRef.current = true
      return
    }
    if (!wasLiveJobRef.current) return
    wasLiveJobRef.current = false

    const next = pendingRef.current.shift()
    setPendingCount(pendingRef.current.length)
    if (next) void invokeAdultRefStart(next)
  }, [job, invokeAdultRefStart])

  const overallProgress = useMemo(() => {
    if (!job || job.totalImages === 0) return 0
    return Math.min(
      100,
      Math.round((job.currentSeedIndex / job.totalImages) * 100),
    )
  }, [job])

  const { setActivity } = useLiveHerActivity()
  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (busy) {
      setActivity('adultRef', { title: '배치 시작', phase: 'running', ...ws })
      return
    }
    if (!job && pendingCount === 0) {
      setActivity('adultRef', null)
      return
    }
    if (!job) {
      setActivity('adultRef', {
        title: '성인 레퍼런스',
        phase: 'idle',
        detail: `대기 ${pendingCount}건`,
        ...ws,
      })
      return
    }
    const live =
      job.status === 'running' ||
      job.status === 'paused' ||
      job.status === 'pending'
    const phase =
      job.status === 'failed' ? 'error' : live ? 'running' : 'done'
    const q = pendingCount > 0 ? ` · 대기 ${pendingCount}건` : ''
    setActivity('adultRef', {
      title: '성인 레퍼런스',
      phase,
      done: job.currentSeedIndex,
      total: job.totalImages,
      detail: `${job.status}${q}`,
      ...ws,
    })
  }, [job, busy, pendingCount, character, spot, setActivity])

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
          />
        </label>

        <label className="field">
          <span>포즈 공통 접미 (프리셋 adultPoseExtra)</span>
          <textarea
            value={presetFields.adultPoseExtra ?? ''}
            onChange={(e) => patchPreset({ adultPoseExtra: e.target.value })}
            rows={2}
          />
        </label>

        <div className="field">
          <span>포즈 선택 ({selectedKeys.length}/{poseKeys.length})</span>
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: 4 }}>
            <button
              type="button"
              className="preset-btn"
              onClick={() => toggleAll(true)}
            >
              전체
            </button>
            <button
              type="button"
              className="preset-btn"
              onClick={() => toggleAll(false)}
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
              />
              {' 랜덤 (매번 다른 결과)'}
            </label>
            <label>
              <input
                type="radio"
                name="adult-ref-seed-mode"
                checked={seedMode === 'fixed'}
                onChange={() => setSeedMode('fixed')}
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
          />
        </label>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            onClick={() => void handleStart()}
            disabled={busy || !outputDir || selectedKeys.length === 0}
          >
            {busy
              ? '시작 중…'
              : isLive
                ? `대기열에 추가${pendingCount > 0 ? ` (${pendingCount}건)` : ''}`
                : `자동화 시작 (예상 ${totalImages}장)`}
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

const FACESWAP_BATCH_POLL_MS = 2000

function faceSwapBatchJobIsLive(job: FaceSwapBatchJob | null): boolean {
  return (
    !!job &&
    (job.status === 'running' ||
      job.status === 'paused' ||
      job.status === 'pending')
  )
}

/**
 * Face Swap — 폴더 배치: `face_mask.py` + SeeDream 4.5 (이중 이미지).
 * 입력 포즈 트리(`<input>/<pose>/`) 또는 평면(`<input>/`) 자동 감지.
 *
 * 백엔드: `/api/liveher/face-swap-batch/*`
 */
export function LiveHerFaceSwapPanel({
  presetFields,
  patchPreset,
}: {
  presetFields: LiveHerPresetFields
  patchPreset: PatchPreset
}) {
  const { paths, character, spot } = useWorkspace()

  const [error, setError] = useState<string | null>(null)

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

  const [batchInputDir, setBatchInputDir] = useState<string>(
    () => paths?.adultRefImages ?? '',
  )
  const [batchOutputDir, setBatchOutputDir] = useState<string>(() =>
    paths ? paths.imageAdult.replace(/[\\/]+$/, '') : '',
  )
  const [loraDatasetDir, setLoraDatasetDir] = useState<string>(
    () => paths?.loraDataset ?? '',
  )

  // workspace paths 기본값: 캐릭터·스팟(workspace)이 바뀔 때만 paths 로 덮어씁니다.
  // 같은 작업 공간에서 경로 새로고침만 하는 경우 사용자가 수정한 폴더는 유지합니다.
  const batchPathsSyncedForWorkspaceRef = useRef('')
  useEffect(() => {
    const key = `${character}|${spot}`
    if (!character.trim() || !spot.trim() || !paths) {
      batchPathsSyncedForWorkspaceRef.current = ''
      return
    }
    if (batchPathsSyncedForWorkspaceRef.current === key) return
    batchPathsSyncedForWorkspaceRef.current = key
    setBatchInputDir(paths.adultRefImages)
    setBatchOutputDir(paths.imageAdult.replace(/[\\/]+$/, ''))
    setLoraDatasetDir(paths.loraDataset)
  }, [character, spot, paths])
  const faceSwapPendingRef = useRef<FaceSwapBatchStartParams[]>([])
  const faceSwapWasLiveRef = useRef(false)
  const faceSwapIdleRunLockRef = useRef(false)
  const [faceSwapPendingCount, setFaceSwapPendingCount] = useState(0)
  const [batchSoft, setBatchSoft] = useState(false)
  const [chunkSize, setChunkSize] = useState(8)
  const [seedsPerImage, setSeedsPerImage] = useState(3)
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

  const invokeFaceSwapStart = useCallback(async (payload: FaceSwapBatchStartParams) => {
    setBatchBusy(true)
    try {
      const j = await faceSwapBatchClient.start(payload)
      setBatchJob(j)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'batch start failed')
      throw e
    } finally {
      setBatchBusy(false)
    }
  }, [])

  function buildFaceSwapPayload(): FaceSwapBatchStartParams | null {
    setError(null)
    if (!batchInputDir.trim() || !batchOutputDir.trim()) {
      setError('입력/출력 폴더를 입력하세요')
      return null
    }
    if (!loraDatasetDir.trim()) {
      setError('로라 제작용 이미지셋(루트) 폴더 경로를 입력하세요')
      return null
    }
    return {
      inputDir: batchInputDir.trim(),
      outputDir: batchOutputDir.trim(),
      loraDatasetDir: loraDatasetDir.trim(),
      soft: batchSoft,
      chunkSize,
      seedsPerImage,
      saveMaskedImages,
      seedreamPrompt: (() => {
        const core =
          presetFields.faceSwapSeedreamPrompt ??
          FACE_SWAP_SEEDREAM_PROMPT_DEFAULT
        const t = core.trim()
        return t.length > 0 ? t : undefined
      })(),
      seedreamPromptPrefix: presetFields.faceSwapSeedreamPromptPrefix ?? '',
      seedreamPromptSuffix: presetFields.faceSwapSeedreamPromptSuffix ?? '',
    }
  }

  async function startBatch() {
    const payload = buildFaceSwapPayload()
    if (!payload) return
    const liveNow = faceSwapBatchJobIsLive(batchJob)
    if (liveNow || batchBusy) {
      faceSwapPendingRef.current.push(payload)
      setFaceSwapPendingCount(faceSwapPendingRef.current.length)
      return
    }
    if (faceSwapIdleRunLockRef.current) {
      faceSwapPendingRef.current.push(payload)
      setFaceSwapPendingCount(faceSwapPendingRef.current.length)
      return
    }
    faceSwapIdleRunLockRef.current = true
    try {
      await invokeFaceSwapStart(payload)
    } catch {
      /* setError handled in invokeFaceSwapStart */
    } finally {
      faceSwapIdleRunLockRef.current = false
    }
  }

  useEffect(() => {
    const live = faceSwapBatchJobIsLive(batchJob)
    if (live) {
      faceSwapWasLiveRef.current = true
      return
    }
    if (!faceSwapWasLiveRef.current) return
    faceSwapWasLiveRef.current = false

    const next = faceSwapPendingRef.current.shift()
    setFaceSwapPendingCount(faceSwapPendingRef.current.length)
    if (!next) return

    void invokeFaceSwapStart(next).catch(() => {})
  }, [batchJob, invokeFaceSwapStart])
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

  const { setActivity } = useLiveHerActivity()
  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (batchBusy) {
      setActivity('faceSwap', {
        title: 'Face Swap 배치',
        phase: 'running',
        ...ws,
      })
      return
    }
    if (!batchJob && faceSwapPendingCount === 0) {
      setActivity('faceSwap', null)
      return
    }
    if (!batchJob) {
      setActivity('faceSwap', {
        title: 'Face Swap 배치',
        phase: 'idle',
        detail:
          faceSwapPendingCount > 0
            ? `대기 ${faceSwapPendingCount}건`
            : undefined,
        ...ws,
      })
      return
    }
    const live = batchLive
    const phase =
      batchJob.status === 'failed' ? 'error' : live ? 'running' : 'done'
    const q = faceSwapPendingCount > 0 ? ` · 대기 ${faceSwapPendingCount}건` : ''
    setActivity('faceSwap', {
      title: 'Face Swap 배치',
      phase,
      done: batchJob.doneImages,
      total: batchJob.totalImages,
      detail: `${batchJob.status}${q}`,
      ...ws,
    })
  }, [
    batchJob,
    batchBusy,
    batchLive,
    faceSwapPendingCount,
    character,
    spot,
    setActivity,
  ])

  // ── render ─────────────────────────────────────────────────────────────────
  return (
    <section className="panel">
      <p className="sub panel-intro">
        SeeDream 4.5 이중 이미지(로라 제작용 참조 + 마스크 RGBA) +{' '}
        <code>facemask/face_mask.py</code>(YOLOv8+SAM) 폴더 배치 Face Swap.
        레거시 Comfy Moody 단일 실행은 API <code>/api/liveher/faceswap/legacy/run</code>.
        Face Swap 전용 생성 옵션: SeeDream-4-5 <code>size=3040x5504</code>(4K 9:16),{' '}
        <code>watermark=false</code>.
      </p>

      {fmAvail && !fmAvail.available && (
        <p className="err">
          face_mask.py 사용 불가: {fmAvail.reason ?? 'unknown'} · 백엔드의 <code>FACEMASK_PYTHON_BIN</code> 환경 변수와 facemask/ 의존성 설치를 확인하세요.
        </p>
      )}

      <label className="field">
        <span>SeeDream 접두 (선택)</span>
        <textarea
          value={presetFields.faceSwapSeedreamPromptPrefix ?? ''}
          onChange={(e) =>
            patchPreset({ faceSwapSeedreamPromptPrefix: e.target.value })
          }
          rows={2}
          placeholder="본문 앞에 붙습니다. 여러 줄 가능."
        />
      </label>
      <label className="field">
        <span>
          SeeDream 본문 프롬프트{' '}
          <span className="hint">(기본 영문이 채워져 있으며 프리셋에 저장됩니다)</span>
        </span>
        <textarea
          value={
            presetFields.faceSwapSeedreamPrompt ??
            FACE_SWAP_SEEDREAM_PROMPT_DEFAULT
          }
          onChange={(e) => patchPreset({ faceSwapSeedreamPrompt: e.target.value })}
          rows={6}
          placeholder="필요 시 수정. 전부 지우면 서버 기본 문장으로 대체됩니다."
        />
      </label>
      <label className="field">
        <span>SeeDream 접미 (선택)</span>
        <textarea
          value={presetFields.faceSwapSeedreamPromptSuffix ?? ''}
          onChange={(e) =>
            patchPreset({ faceSwapSeedreamPromptSuffix: e.target.value })
          }
          rows={2}
          placeholder="본문 뒤에 붙습니다."
        />
      </label>

      <label className="field">
        <span>
          로라 제작용 이미지셋 루트{' '}
          <span className="hint">
            (아래 <code>front</code> / <code>side</code> / <code>back</code> — 포즈마다 여러 장 두면 스왑 시마다 무작위 1장)
          </span>
        </span>
        <input
          type="text"
          value={loraDatasetDir}
          onChange={(e) => setLoraDatasetDir(e.target.value)}
          placeholder={
            paths?.loraDataset ?? '예: D:/.../스팟/로라 제작용 이미지셋'
          }
        />
      </label>

      <>
        <label className="field">
          <span>입력 폴더 (포즈 트리 또는 평면 자동 감지)</span>
          <input
            type="text"
            value={batchInputDir}
            onChange={(e) => setBatchInputDir(e.target.value)}
            placeholder={paths?.adultRefImages ?? '예: D:/.../레퍼런스 성인용 이미지'}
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
                ? paths.imageAdult.replace(/[\\/]+$/, '')
                : '예: D:/.../성인용 이미지'
            }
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
          />
        </label>
        <label className="field">
          <span>
            입력당 출력 수 (1–6) — face-mask 1회 재사용 + SeeDream N회 호출 (API에 시드
            고정이 없으면 각 호출은 비결정론적일 수 있음).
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
          />
          <span>
            마스킹 PNG 도 저장
            <span className="hint" style={{ marginLeft: '0.4rem' }}>
              (<code>{batchOutputDir.trim() || '<출력 폴더>'}/_mask/&lt;그룹&gt;/&lt;파일&gt;__mask.png</code> 에 RGBA 사본.
              동일 경로에 파일이 있으면 재생성 없이 그대로 사용)
            </span>
          </span>
        </label>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            disabled={
              batchBusy ||
              !batchInputDir.trim() ||
              !batchOutputDir.trim() ||
              !loraDatasetDir.trim() ||
              fmAvail?.available === false
            }
            onClick={() => void startBatch()}
          >
            {batchBusy
              ? '시작 중…'
              : batchLive
                ? `대기열에 추가${faceSwapPendingCount > 0 ? ` (${faceSwapPendingCount}건)` : ''}`
                : '자동화 시작'}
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
        {faceSwapPendingCount > 0 && (
          <p className="meta" style={{ marginTop: 6 }}>
            순차 실행 대기: <strong>{faceSwapPendingCount}</strong>건
          </p>
        )}

        {batchJob && (
          <div className="meta" style={{ display: 'grid', gap: 4 }}>
            <div>
              상태: <code>{batchJob.status}</code> · job{' '}
              <code>{batchJob.id.slice(0, 8)}…</code>
            </div>
            <div>
              SeeDream: <code>{batchJob.seedreamSize}</code> · watermark{' '}
              <code>{String(batchJob.seedreamWatermark)}</code> · prompt{' '}
              <strong>{batchJob.seedreamPromptComposed.length}</strong> chars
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
                  {' '}/ <strong>{batchJob.totalOutputs}</strong> SeeDream 출력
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

      {error && <p className="err">{error}</p>}
    </section>
  )
}
