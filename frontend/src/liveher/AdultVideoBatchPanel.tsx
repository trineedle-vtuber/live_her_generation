import { useCallback, useEffect, useState } from 'react'
// `useEffect` 는 폴링/언마운트 정리에만 사용. characterPrefix prefill 은
// React 권장 "previous-prop 비교" 패턴 (render 중 setState) 로 처리.
import {
  adultVideoBatchClient,
  type AdultWanI2vModel,
  type BatchImageTask,
  type BatchJob,
  type StartParams,
} from '../api/adultVideoBatchClient'
import { useWorkspace } from '../context/WorkspaceContext'
import { useLiveHerActivity, formatActivityWorkspaceLabel } from '../context/LiveHerActivityContext'
import type { LiveHerPresetFields } from '../types/characterPreset'

/**
 * 성인용 영상 자동화 — auto-comfy `BatchProcessor.tsx` 의 LiveHer 압축 포팅.
 *
 *  - 입력 폴더(고정 readonly): 작업공간의 `paths.imageAdult` (= 성인용 이미지 루트; Face Swap 결과 포함).
 *  - 출력 폴더(고정 readonly): `paths.videoAdult` (= 성인용 영상).
 *  - 접두 프롬프트는 프리셋의 `characterPrefix` 를 자동 prefill, 사용자가 수정 가능.
 *  - 옵션: 2.2 Spicy / 2.7 Spicy I2V, 길이·해상도(모델별), 입력 1장당 영상 수(1–6).
 *  - 진행률은 `GET /:jobId/status` 폴링으로 갱신 (실행 중일 때 2초 간격).
 *
 * 폴더/카테고리 매핑은 `frontend/src/liveher/outputLayout.ts` `PANEL_CATEGORY` 와 백엔드
 * `backend/src/liveher/folderLayout.ts` 를 같이 보세요.
 */

interface Props {
  presetFields: LiveHerPresetFields
}

const POLL_INTERVAL_MS = 2000

export default function AdultVideoBatchPanel({ presetFields }: Props) {
  const { paths, workspaceReady, character, spot } = useWorkspace()

  const inputPath = paths?.imageAdult ?? ''
  const outputPath = paths?.videoAdult ?? ''

  const [prefixPrompt, setPrefixPrompt] = useState(
    () => presetFields.characterPrefix?.trim() ?? '',
  )
  // 입력 1장당 호출할 Wan2.2 Spicy 횟수. 시드는 매 호출마다 서버측 랜덤 (재현
  // 불필요한 운영 흐름 — 다양성만 챙기면 충분).
  const [videosPerImage, setVideosPerImage] = useState<number>(2)
  const [wanModel, setWanModel] = useState<AdultWanI2vModel>('wan27')
  const [duration, setDuration] = useState<number>(5)
  const [resolution, setResolution] = useState<'480p' | '720p' | '1080p'>(
    '720p',
  )

  const [scanning, setScanning] = useState(false)
  const [scanned, setScanned] = useState<BatchImageTask[]>([])
  const [scanError, setScanError] = useState<string | null>(null)

  // 여러 작업 공간에서 시작한 job 들을 동시에 추적/표시. 백엔드는 job 단위로
  // 독립 실행하므로(전역 락 없음) 프론트도 순차 대기열 없이 병렬로 보유.
  const [jobs, setJobs] = useState<BatchJob[]>([])
  // jobId → 시작 시점의 작업 공간 라벨(캐릭터·스팟).
  const [jobLabels, setJobLabels] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [logs, setLogs] = useState<string[]>([])

  function batchJobIsLive(j: BatchJob | null): boolean {
    return (
      !!j &&
      (j.status === 'running' || j.status === 'paused' || j.status === 'pending')
    )
  }

  // characterPrefix 를 처음 들어왔을 때만 prefill, 사용자가 손대면 덮어쓰지 않음.
  // 비동기로 들어오는 prop 변화를 감지하기 위해 previous value 와 비교 (React 가
  // effect 보다 권장하는 패턴 — render 중 setState 는 같은 렌더에 batch 됨).
  const [prefilled, setPrefilled] = useState(
    () => Boolean(presetFields.characterPrefix?.trim()),
  )
  const [prevCharacterPrefix, setPrevCharacterPrefix] = useState(
    presetFields.characterPrefix,
  )
  if (presetFields.characterPrefix !== prevCharacterPrefix) {
    setPrevCharacterPrefix(presetFields.characterPrefix)
    if (!prefilled) {
      const cp = presetFields.characterPrefix?.trim()
      if (cp) {
        setPrefixPrompt(cp)
        setPrefilled(true)
      }
    }
  }

  const localLog = useCallback((msg: string) => {
    const ts = new Date().toLocaleTimeString()
    setLogs((prev) => [...prev, `[${ts}] ${msg}`])
  }, [])

  const handleScan = useCallback(async () => {
    if (!inputPath) {
      setScanError('작업 공간을 먼저 선택하세요.')
      return
    }
    setScanError(null)
    setScanning(true)
    try {
      const images = await adultVideoBatchClient.scanFolder(inputPath)
      setScanned(images)
      localLog(`스캔 완료: ${images.length}장 (${inputPath})`)
      const groups = images.reduce<Record<string, number>>((acc, img) => {
        acc[img.poseName] = (acc[img.poseName] ?? 0) + 1
        return acc
      }, {})
      Object.entries(groups).forEach(([pose, count]) => {
        localLog(`  · ${pose}: ${count}장`)
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : '스캔 실패'
      setScanError(msg)
      localLog(`스캔 실패: ${msg}`)
    } finally {
      setScanning(false)
    }
  }, [inputPath, localLog])

  const buildStartPayload = useCallback((): StartParams | null => {
    if (!workspaceReady || !inputPath || !outputPath) {
      setError('작업 공간(캐릭터·스팟)을 먼저 선택하세요.')
      return null
    }
    const pfx = prefixPrompt.trim()
    if (!pfx) {
      setError('접두 프롬프트를 입력하세요.')
      return null
    }
    return {
      folderPath: inputPath,
      outputFolderPath: outputPath,
      prefixPrompt: pfx,
      videosPerImage,
      wanModel,
      duration,
      resolution,
    }
  }, [
    workspaceReady,
    inputPath,
    outputPath,
    prefixPrompt,
    videosPerImage,
    wanModel,
    duration,
    resolution,
  ])

  const invokeVideoBatchStart = useCallback(
    async (params: StartParams) => {
      const appendLine = (msg: string) => {
        const ts = new Date().toLocaleTimeString()
        setLogs((prev) => [...prev, `[${ts}] ${msg}`])
      }
      setBusy(true)
      try {
        const created = await adultVideoBatchClient.start(params)
        const label = formatActivityWorkspaceLabel(character, spot) ?? ''
        setJobs((prev) => [created, ...prev])
        setJobLabels((prev) => ({ ...prev, [created.id]: label }))
        appendLine(
          `작업 시작${label ? ` [${label}]` : ''}: ${created.totalImages}장 × ${params.videosPerImage} (랜덤 시드) = ${created.totalVideos}개 영상`,
        )
      } catch (e) {
        const msg = e instanceof Error ? e.message : '시작 실패'
        setError(msg)
        appendLine(`시작 실패: ${msg}`)
      } finally {
        setBusy(false)
      }
    },
    [character, spot],
  )

  const handleStart = useCallback(async () => {
    setError(null)
    const payload = buildStartPayload()
    if (!payload) return
    // 백엔드가 job 단위로 병렬 실행하므로 항상 새 job 을 즉시 시작.
    await invokeVideoBatchStart(payload)
  }, [buildStartPayload, invokeVideoBatchStart])

  const refreshJob = useCallback(async (jobId: string) => {
    try {
      const next = await adultVideoBatchClient.getStatus(jobId)
      setJobs((prev) => prev.map((j) => (j.id === jobId ? next : j)))
    } catch (e) {
      console.warn('[adult-video-batch] refresh failed:', e)
    }
  }, [])

  const handlePause = useCallback(
    async (jobId: string) => {
      try {
        await adultVideoBatchClient.pause(jobId)
        localLog('일시정지 요청')
        await refreshJob(jobId)
      } catch (e) {
        localLog(`일시정지 실패: ${e instanceof Error ? e.message : e}`)
      }
    },
    [localLog, refreshJob],
  )

  const handleResume = useCallback(
    async (jobId: string) => {
      try {
        await adultVideoBatchClient.resume(jobId)
        localLog('재개 요청')
        await refreshJob(jobId)
      } catch (e) {
        localLog(`재개 실패: ${e instanceof Error ? e.message : e}`)
      }
    },
    [localLog, refreshJob],
  )

  const handleStop = useCallback(
    async (jobId: string) => {
      if (!window.confirm('현재 배치 작업을 중지하시겠습니까?')) return
      try {
        await adultVideoBatchClient.stop(jobId)
        localLog('중지 요청')
        await refreshJob(jobId)
      } catch (e) {
        localLog(`중지 실패: ${e instanceof Error ? e.message : e}`)
      }
    },
    [localLog, refreshJob],
  )

  // live(running/paused/pending) job 이 하나라도 있으면 모두 폴링.
  const hasLiveJob = jobs.some((j) => batchJobIsLive(j))
  useEffect(() => {
    if (!hasLiveJob) return
    const id = setInterval(() => {
      setJobs((prev) => {
        prev
          .filter((j) => batchJobIsLive(j))
          .forEach((j) => {
            void (async () => {
              try {
                const next = await adultVideoBatchClient.getStatus(j.id)
                setJobs((cur) =>
                  cur.map((c) => (c.id === next.id ? next : c)),
                )
              } catch (e) {
                console.warn('[adult-video-batch] poll failed:', e)
              }
            })()
          })
        return prev
      })
    }, POLL_INTERVAL_MS)
    return () => clearInterval(id)
  }, [hasLiveJob])

  function jobDoneCount(j: BatchJob): number {
    return (
      Math.max(0, j.currentImageIndex - 1) * j.videosPerImage +
      j.currentVideoIndex
    )
  }

  function jobProgress(j: BatchJob): number {
    if (j.totalVideos === 0) return 0
    return Math.min(100, Math.round((jobDoneCount(j) / j.totalVideos) * 100))
  }

  const { setActivity } = useLiveHerActivity()
  useEffect(() => {
    if (busy && jobs.length === 0) {
      setActivity('adultVideoBatch', {
        title: '배치 시작',
        phase: 'running',
      })
      return
    }
    if (jobs.length === 0) {
      setActivity('adultVideoBatch', null)
      return
    }
    const liveJobs = jobs.filter((j) => batchJobIsLive(j))
    const done = jobs.reduce((sum, j) => sum + jobDoneCount(j), 0)
    const total = jobs.reduce((sum, j) => sum + j.totalVideos, 0)
    const anyFailed = jobs.some((j) => j.status === 'failed')
    const phase =
      liveJobs.length > 0 ? 'running' : anyFailed ? 'error' : 'done'
    const liveLabels = liveJobs
      .map((j) => jobLabels[j.id])
      .filter((l): l is string => Boolean(l))
    const detail =
      liveJobs.length > 0
        ? liveLabels.length > 0
          ? `실행 ${liveJobs.length}건 · ${liveLabels.join(', ')}`
          : `실행 ${liveJobs.length}건`
        : `완료 (총 ${jobs.length}건)`
    setActivity('adultVideoBatch', {
      title: '성인 영상 배치',
      phase,
      done,
      total,
      detail,
    })
  }, [jobs, jobLabels, busy, setActivity])

  return (
    <section className="panel">
      <p className="sub hint" style={{ margin: 0 }}>
        성인용 이미지(스팟의 <code>성인용 이미지</code> 폴더, 포즈별 하위 폴더 트리)를 일괄
        스캔해 <strong>2.2 Spicy / 2.7 Spicy I2V</strong>(MuleRouter)로 영상을 만들고{' '}
        <code>성인용 영상/&lt;포즈&gt;/</code> 에 저장합니다. 포즈 프롬프트는{' '}
        <code>backend/data/liveher/adult-video-prompts.json</code>{' '}
        (auto-comfy <code>pose-config.json</code> 1:1 사본)에서 관리합니다.
      </p>

      <div className="form" style={{ marginTop: '0.75rem' }}>
        <label className="field">
          <span>입력 폴더 (성인용 이미지)</span>
          <input
            type="text"
            value={inputPath}
            readOnly
            placeholder="작업 공간 선택 필요"
          />
        </label>
        <label className="field">
          <span>출력 폴더 (성인용 영상)</span>
          <input
            type="text"
            value={outputPath}
            readOnly
            placeholder="작업 공간 선택 필요"
          />
        </label>

        <label className="field">
          <span>접두 프롬프트 (체형/캐릭터 일관성용 — 모든 호출에 동일하게 prepend)</span>
          <textarea
            value={prefixPrompt}
            onChange={(e) => setPrefixPrompt(e.target.value)}
            rows={3}
            placeholder="예: 1girl, long hair, blue eyes, school uniform"
          />
        </label>

        <label className="field">
          <span>
            입력 1장당 영상 수 (1–6) — 모든 호출이 <strong>랜덤 시드</strong>.
            현재 설정: <strong>{videosPerImage}</strong>개/이미지
          </span>
          <input
            type="number"
            min={1}
            max={6}
            value={videosPerImage}
            onChange={(e) =>
              setVideosPerImage(
                Math.max(1, Math.min(6, Number(e.target.value) || 1)),
              )
            }
          />
        </label>

        <label className="field">
          <span>I2V 모델</span>
          <select
            value={wanModel}
            onChange={(e) => {
              const m = e.target.value as AdultWanI2vModel
              setWanModel(m)
              if (m === 'wan27') {
                setResolution((prev) =>
                  prev === '480p' ? '720p' : prev,
                )
                setDuration((prev) =>
                  Math.max(2, Math.min(15, prev)),
                )
              } else {
                setResolution((prev) =>
                  prev === '1080p' ? '720p' : prev,
                )
                setDuration((prev) => (prev >= 8 ? 8 : 5))
              }
            }}
          >
            <option value="wan22">2.2 Spicy</option>
            <option value="wan27">2.7 Spicy</option>
          </select>
        </label>

        <label className="field">
          <span>길이 (초)</span>
          {wanModel === 'wan22' ? (
            <select
              value={String(duration)}
              onChange={(e) =>
                setDuration(e.target.value === '8' ? 8 : 5)
              }
            >
              <option value="5">5초</option>
              <option value="8">8초</option>
            </select>
          ) : (
            <input
              type="number"
              min={2}
              max={15}
              value={duration}
              onChange={(e) => {
                const n = Number(e.target.value)
                setDuration(
                  Number.isFinite(n)
                    ? Math.max(2, Math.min(15, Math.floor(n)))
                    : 5,
                )
              }}
            />
          )}
        </label>

        <label className="field">
          <span>해상도</span>
          {wanModel === 'wan22' ? (
            <select
              value={resolution === '1080p' ? '720p' : resolution}
              onChange={(e) =>
                setResolution(e.target.value === '720p' ? '720p' : '480p')
              }
            >
              <option value="480p">480p</option>
              <option value="720p">720p</option>
            </select>
          ) : (
            <select
              value={resolution === '480p' ? '720p' : resolution}
              onChange={(e) =>
                setResolution(
                  e.target.value === '1080p' ? '1080p' : '720p',
                )
              }
            >
              <option value="720p">720p</option>
              <option value="1080p">1080p</option>
            </select>
          )}
        </label>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            onClick={() => void handleScan()}
            disabled={scanning || !inputPath}
          >
            {scanning ? '스캔 중…' : '입력 폴더 스캔'}
          </button>
          <button
            type="button"
            onClick={() => void handleStart()}
            disabled={busy || !inputPath || !outputPath}
          >
            {busy ? '시작 중…' : '자동화 시작'}
          </button>
        </div>

        {scanError && <p className="err">{scanError}</p>}
        {error && <p className="err">{error}</p>}

        {scanned.length > 0 && jobs.length === 0 && (
          <p className="meta">
            발견된 이미지: <strong>{scanned.length}</strong>장 · 영상 예상 수{' '}
            <strong>{scanned.length * videosPerImage}</strong>개
          </p>
        )}

        {jobs.length > 0 && (
          <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
            {jobs.map((j) => {
              const live = batchJobIsLive(j)
              const label = jobLabels[j.id]
              return (
                <div
                  key={j.id}
                  className="meta"
                  style={{
                    display: 'grid',
                    gap: 4,
                    border: '1px solid #2a2a2a',
                    borderRadius: 6,
                    padding: 8,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      gap: '0.5rem',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                    }}
                  >
                    <strong>{label || '작업 공간 미상'}</strong>
                    <span>
                      상태: <code>{j.status}</code> · job{' '}
                      <code>{j.id.slice(0, 8)}…</code>
                    </span>
                    {j.status === 'running' && (
                      <button
                        type="button"
                        onClick={() => void handlePause(j.id)}
                      >
                        일시정지
                      </button>
                    )}
                    {j.status === 'paused' && (
                      <button
                        type="button"
                        onClick={() => void handleResume(j.id)}
                      >
                        재개
                      </button>
                    )}
                    {live && (
                      <button
                        type="button"
                        onClick={() => void handleStop(j.id)}
                      >
                        중지
                      </button>
                    )}
                  </div>
                  <div>
                    모델:{' '}
                    <code>
                      {j.wanModel === 'wan27' ? '2.7 Spicy' : '2.2 Spicy'}
                    </code>
                    {' · '}
                    {j.duration}s · <code>{j.resolution}</code>
                  </div>
                  <div>
                    이미지 진행: <strong>{j.currentImageIndex}</strong> /{' '}
                    <strong>{j.totalImages}</strong> · 현재 이미지의 영상:{' '}
                    <strong>{j.currentVideoIndex}</strong> /{' '}
                    <strong>{j.videosPerImage}</strong>
                  </div>
                  <div>
                    전체 진행률: <strong>{jobProgress(j)}%</strong> (
                    <strong>{j.totalVideos}</strong>개 중 {jobDoneCount(j)} 완료)
                  </div>
                  {j.error && <div className="err">에러: {j.error}</div>}
                  {j.logs.length > 0 && (
                    <details style={{ marginTop: 2 }}>
                      <summary>job 로그</summary>
                      <pre
                        style={{
                          maxHeight: 200,
                          overflow: 'auto',
                          background: '#0b0b0b',
                          color: '#cfcfcf',
                          padding: 8,
                          fontSize: 11,
                          lineHeight: 1.4,
                        }}
                      >
                        {j.logs.join('\n')}
                      </pre>
                    </details>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {logs.length > 0 && (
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
              {logs.join('\n')}
            </pre>
          </details>
        )}
      </div>
    </section>
  )
}
