import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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

  const [job, setJob] = useState<BatchJob | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [logs, setLogs] = useState<string[]>([])

  const pendingRef = useRef<StartParams[]>([])
  const wasLiveJobRef = useRef(false)
  const videoIdleRunLockRef = useRef(false)
  const [pendingCount, setPendingCount] = useState(0)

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

  const invokeVideoBatchStart = useCallback(async (params: StartParams) => {
    const appendLine = (msg: string) => {
      const ts = new Date().toLocaleTimeString()
      setLogs((prev) => [...prev, `[${ts}] ${msg}`])
    }
    setBusy(true)
    try {
      const created = await adultVideoBatchClient.start(params)
      setJob(created)
      appendLine(
        `작업 시작: ${created.totalImages}장 × ${params.videosPerImage} (랜덤 시드) = ${created.totalVideos}개 영상`,
      )
    } catch (e) {
      const msg = e instanceof Error ? e.message : '시작 실패'
      setError(msg)
      appendLine(`시작 실패: ${msg}`)
    } finally {
      setBusy(false)
    }
  }, [])

  const handleStart = useCallback(async () => {
    setError(null)
    const payload = buildStartPayload()
    if (!payload) return

    if (batchJobIsLive(job) || busy) {
      pendingRef.current.push(payload)
      const n = pendingRef.current.length
      setPendingCount(n)
      localLog(`대기열에 추가 (총 ${n}건)`)
      return
    }
    if (videoIdleRunLockRef.current) {
      pendingRef.current.push(payload)
      const n = pendingRef.current.length
      setPendingCount(n)
      localLog(`대기열에 추가 (총 ${n}건)`)
      return
    }

    videoIdleRunLockRef.current = true
    try {
      await invokeVideoBatchStart(payload)
    } finally {
      videoIdleRunLockRef.current = false
    }
  }, [
    buildStartPayload,
    job,
    busy,
    invokeVideoBatchStart,
    localLog,
  ])

  const handlePause = useCallback(async () => {
    if (!job) return
    try {
      await adultVideoBatchClient.pause(job.id)
      localLog('일시정지 요청')
    } catch (e) {
      localLog(`일시정지 실패: ${e instanceof Error ? e.message : e}`)
    }
  }, [job, localLog])

  const handleResume = useCallback(async () => {
    if (!job) return
    try {
      await adultVideoBatchClient.resume(job.id)
      localLog('재개 요청')
    } catch (e) {
      localLog(`재개 실패: ${e instanceof Error ? e.message : e}`)
    }
  }, [job, localLog])

  const handleStop = useCallback(async () => {
    if (!job) return
    if (!window.confirm('현재 배치 작업을 중지하시겠습니까?')) return
    try {
      await adultVideoBatchClient.stop(job.id)
      localLog('중지 요청')
    } catch (e) {
      localLog(`중지 실패: ${e instanceof Error ? e.message : e}`)
    }
  }, [job, localLog])

  // 실행/일시정지 상태일 때만 폴링 — completed/failed/stopped 면 폴링 멈춤.
  useEffect(() => {
    if (!job) return
    const isLive =
      job.status === 'running' ||
      job.status === 'paused' ||
      job.status === 'pending'
    if (!isLive) return

    const id = setInterval(async () => {
      try {
        const next = await adultVideoBatchClient.getStatus(job.id)
        setJob(next)
      } catch (e) {
        console.warn('[adult-video-batch] poll failed:', e)
      }
    }, POLL_INTERVAL_MS)
    return () => clearInterval(id)
  }, [job])

  useEffect(() => {
    const live = batchJobIsLive(job)
    if (live) {
      wasLiveJobRef.current = true
      return
    }
    if (!wasLiveJobRef.current) return
    wasLiveJobRef.current = false
    const next = pendingRef.current.shift()
    setPendingCount(pendingRef.current.length)
    if (next) void invokeVideoBatchStart(next)
  }, [job, invokeVideoBatchStart])

  const overallProgress = useMemo(() => {
    if (!job || job.totalVideos === 0) return 0
    const vpi = job.videosPerImage
    const done =
      Math.max(0, job.currentImageIndex - 1) * vpi + job.currentVideoIndex
    return Math.min(100, Math.round((done / job.totalVideos) * 100))
  }, [job])

  const isRunning = job?.status === 'running'
  const isPaused = job?.status === 'paused'
  const isLive = isRunning || isPaused || job?.status === 'pending'

  const { setActivity } = useLiveHerActivity()
  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (busy) {
      setActivity('adultVideoBatch', {
        title: '배치 시작',
        phase: 'running',
        ...ws,
      })
      return
    }
    if (!job && pendingCount === 0) {
      setActivity('adultVideoBatch', null)
      return
    }
    if (!job) {
      setActivity('adultVideoBatch', {
        title: '성인 영상 배치',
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
    const vpi = job.videosPerImage
    const done =
      Math.max(0, job.currentImageIndex - 1) * vpi + job.currentVideoIndex
    const phase =
      job.status === 'failed' ? 'error' : live ? 'running' : 'done'
    const q = pendingCount > 0 ? ` · 대기 ${pendingCount}건` : ''
    setActivity('adultVideoBatch', {
      title: '성인 영상 배치',
      phase,
      done,
      total: job.totalVideos,
      detail: `${job.status}${q}`,
      ...ws,
    })
  }, [job, busy, pendingCount, character, spot, setActivity])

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
            {busy
              ? '시작 중…'
              : isLive
                ? `대기열에 추가${pendingCount > 0 ? ` (${pendingCount}건)` : ''}`
                : '자동화 시작'}
          </button>
          {isRunning && (
            <button type="button" onClick={() => void handlePause()}>
              일시정지
            </button>
          )}
          {isPaused && (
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

        {pendingCount > 0 && (
          <p className="meta" style={{ marginTop: 6 }}>
            순차 실행 대기: <strong>{pendingCount}</strong>건
          </p>
        )}

        {scanError && <p className="err">{scanError}</p>}
        {error && <p className="err">{error}</p>}

        {scanned.length > 0 && !job && (
          <p className="meta">
            발견된 이미지: <strong>{scanned.length}</strong>장 · 영상 예상 수{' '}
            <strong>{scanned.length * videosPerImage}</strong>개
          </p>
        )}

        {job && (
          <div className="meta" style={{ display: 'grid', gap: 4 }}>
            <div>
              상태: <code>{job.status}</code> · job{' '}
              <code>{job.id.slice(0, 8)}…</code>
            </div>
            <div>
              모델:{' '}
              <code>
                {job.wanModel === 'wan27' ? '2.7 Spicy' : '2.2 Spicy'}
              </code>
              {' · '}
              {job.duration}s · <code>{job.resolution}</code>
            </div>
            <div>
              이미지 진행: <strong>{job.currentImageIndex}</strong> /{' '}
              <strong>{job.totalImages}</strong> · 현재 이미지의 영상:{' '}
              <strong>{job.currentVideoIndex}</strong> /{' '}
              <strong>{job.videosPerImage}</strong>
            </div>
            <div>
              전체 진행률: <strong>{overallProgress}%</strong> (
              <strong>{job.totalVideos}</strong>개 중{' '}
              {Math.max(0, job.currentImageIndex - 1) * job.videosPerImage +
                job.currentVideoIndex}{' '}
              완료)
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
