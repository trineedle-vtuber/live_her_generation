import { useCallback, useEffect, useMemo, useState } from 'react'
import { generalVideoAutomationClient } from '../api/generalVideoAutomationClient'
import { useWorkspace } from '../context/WorkspaceContext'
import { useLiveHerActivity, formatActivityWorkspaceLabel } from '../context/LiveHerActivityContext'
import type { LiveHerPresetFields } from '../types/characterPreset'

/** auto-comfy `AUTOMATION_EMOTIONS` 과 동일 순서. */
const AUTOMATION_EMOTIONS = [
  'Angry',
  'Sad',
  'Aroused',
  'Neutral',
  'Happy',
] as const

type TargetClothing = 'all' | 'clothed' | 'naked'

interface Props {
  presetFields: LiveHerPresetFields
}

const POLL_MS = 5000

function isJobPending(status: string | undefined): boolean {
  return (
    status === 'queued' ||
    status === 'processing' ||
    status === 'retrying' ||
    status === undefined
  )
}

function pickRecord(v: unknown): Record<string, unknown> | null {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    return v as Record<string, unknown>
  }
  return null
}

function fmtPlanned(scanData: Record<string, unknown>): string {
  const planned = pickRecord(scanData.planned)
  if (!planned) return ''
  const idle = planned.idle
  const speak = planned.speakTotal
  const vIdle = planned.idleVideos
  const vSpeak = planned.speakVideos
  const total = planned.total
  const videoTotal = planned.videoTotal
  const speakBy = pickRecord(planned.speakByEmotion as unknown)
  const speakLines = speakBy
    ? AUTOMATION_EMOTIONS.map(
        (e) => `${e} ${String(speakBy[e] ?? 0)}`,
      ).join(' · ')
    : ''
  const filters = pickRecord(scanData.filters as unknown)
  const nof = filters?.neutralOnlyFirstFrame
  const nofLabel =
    nof === true ? 'true' : nof === false ? 'false' : '(응답 없음·구버전)'
  const gi = filters?.generateIdle
  const giLabel = gi === true ? 'true' : gi === false ? 'false' : '—'
  const filterLine = filters
    ? `필터: neutralOnlyFirstFrame=${nofLabel} · generateIdle=${giLabel} · 전환=${String(filters.transition ?? '—')} · 의상=${Array.isArray(filters.clothing) ? filters.clothing.join('/') : '—'} · 감정=${Array.isArray(filters.emotions) ? filters.emotions.join('/') : '—'}`
    : ''
  return [
    filterLine,
    `Speak 행(감정별): ${speakLines || '—'}`,
    `예상 작업 수: idle=${String(idle ?? '—')}, speak=${String(speak ?? '—')}, 합계=${String(total ?? '—')}`,
    `예상 클립 수: idle=${String(vIdle ?? '—')}, speak=${String(vSpeak ?? '—')}, 합계=${String(videoTotal ?? '—')}`,
  ]
    .filter(Boolean)
    .join('\n')
}

export default function GeneralVideoAutomationPanel({ presetFields }: Props) {
  const { paths, workspaceReady, character, spot } = useWorkspace()
  const inputPath = paths?.emotionImages ?? ''
  const outputPath = paths?.generalVideo ?? ''

  const [prefixPrompt, setPrefixPrompt] = useState(
    () => presetFields.characterPrefix?.trim() ?? '',
  )
  const [videosPerClip, setVideosPerClip] = useState(1)
  const [idleTargetCount, setIdleTargetCount] = useState(1)
  const [targetClothing, setTargetClothing] =
    useState<TargetClothing>('all')
  const [ignoreExistingOutput, setIgnoreExistingOutput] = useState(false)
  const [generateIdle, setGenerateIdle] = useState(true)
  const [duration, setDuration] = useState(5)
  const [aspectRatio, setAspectRatio] = useState('9:16')
  const [speakOnlyEnabled, setSpeakOnlyEnabled] = useState(false)
  const [speakOnlyClips, setSpeakOnlyClips] = useState(1)
  const [speakOnlyEmotion, setSpeakOnlyEmotion] = useState<string>('Neutral')
  const [speakOnlyDuration, setSpeakOnlyDuration] = useState(8)
  const [speakOnlyClothing, setSpeakOnlyClothing] =
    useState<TargetClothing>('all')
  const [speakOnlyHandVariant, setSpeakOnlyHandVariant] = useState(false)
  const [targetEmotions, setTargetEmotions] = useState<readonly string[]>(() => [
    ...AUTOMATION_EMOTIONS,
  ])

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

  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [scanSummary, setScanSummary] = useState<string | null>(null)
  const [scanBackendHint, setScanBackendHint] = useState<string | null>(null)
  const [scanJson, setScanJson] = useState<string | null>(null)

  const [busy, setBusy] = useState(false)
  const [stopBusy, setStopBusy] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)
  const [trackedIds, setTrackedIds] = useState<string[]>([])
  const [jobStatus, setJobStatus] = useState<Record<string, string>>({})
  const [logs, setLogs] = useState<string[]>([])

  const log = useCallback((msg: string) => {
    const ts = new Date().toLocaleTimeString()
    setLogs((prev) => [...prev, `[${ts}] ${msg}`])
  }, [])

  const toggleEmotion = useCallback((e: string) => {
    setTargetEmotions((prev) =>
      prev.includes(e) ? prev.filter((x) => x !== e) : [...prev, e],
    )
  }, [])

  const scanPayload = useMemo(
    () => ({
      inputPath,
      outputPath,
      videosPerClip,
      idleTargetCount,
      targetClothing,
      targetEmotions: [...targetEmotions],
      ignoreExistingOutput,
      generateIdle,
    }),
    [
      inputPath,
      outputPath,
      videosPerClip,
      idleTargetCount,
      targetClothing,
      targetEmotions,
      ignoreExistingOutput,
      generateIdle,
    ],
  )

  const handleScan = useCallback(async () => {
    if (!inputPath) {
      setScanError('작업 공간(감정별 이미지 경로)이 없습니다.')
      return
    }
    setScanError(null)
    setScanning(true)
    setScanSummary(null)
    setScanBackendHint(null)
    setScanJson(null)
    try {
      const { ok, status, data } =
        await generalVideoAutomationClient.scan(scanPayload)
      const rec = pickRecord(data)
      const err =
        rec && typeof rec.error === 'string' ? rec.error : null
      if (!ok || (rec && rec.success === false)) {
        throw new Error(err || `스캔 실패 HTTP ${status}`)
      }
      const plannedLines = rec ? fmtPlanned(rec) : ''
      setScanSummary(plannedLines || '(planned 없음)')
      const fil = rec ? pickRecord(rec.filters as unknown) : null
      const nof = fil?.neutralOnlyFirstFrame
      if (nof !== true) {
        setScanBackendHint(
          '스캔 응답에 filters.neutralOnlyFirstFrame:true 가 없습니다. LiveHer 백엔드에 Seedance 모듈 로드가 실패했거나(콘솔에 Expected module 경로 확인), automation 라우트가 예전 코드일 수 있습니다. backend 재시작 후에도 같으면 auto-comfy/backend 가 리포에 있는지 확인하세요.',
        )
      } else {
        setScanBackendHint(null)
      }
      setScanJson(JSON.stringify(data, null, 2))
      log(`스캔 완료 · ${plannedLines.replace(/\n/g, ' · ')}`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setScanError(msg)
      log(`스캔 오류: ${msg}`)
    } finally {
      setScanning(false)
    }
  }, [inputPath, scanPayload, log])

  const handleRun = useCallback(async () => {
    if (!workspaceReady || !inputPath || !outputPath) {
      setRunError('캐릭터·스팟을 선택하고, 감정별 이미지·일반 영상 폴더가 있어야 합니다.')
      return
    }
    const prompt = prefixPrompt.trim()
    if (!prompt) {
      setRunError('접두 프롬프트를 입력하세요.')
      return
    }
    if (targetEmotions.length === 0) {
      setRunError('최소 한 가지 감정을 선택하세요.')
      return
    }
    setRunError(null)
    setBusy(true)
    try {
      const body = {
        folderPairs: [
          {
            inputPath,
            outputPath,
            prompt,
            videosPerClip,
            idleTargetCount,
            targetClothing,
            targetEmotions: [...targetEmotions],
            ignoreExistingOutput,
            generateIdle,
            endpointIndex: 0,
          },
        ],
        prefixPrompt: '',
        videosPerClip,
        idleTargetCount,
        targetClothing,
        targetEmotions: [...targetEmotions],
        ignoreExistingOutput,
        generateIdle,
        outputRootPath: '',
        autoOutputByCharacter: false,
        duration,
        aspectRatio,
        watermark: false,
        endpointIndex: 0,
      }
      const { ok, status, data } = await generalVideoAutomationClient.run(body)
      const rec = pickRecord(data)
      const err =
        rec && typeof rec.error === 'string' ? rec.error : null
      const jobIds = rec && Array.isArray(rec.jobIds) ? rec.jobIds : []
      const idStrings = jobIds.filter((id): id is string => typeof id === 'string')
      if (!ok) {
        throw new Error(err || `실행 실패 HTTP ${status}`)
      }
      if (idStrings.length > 0) {
        setTrackedIds((prev) => Array.from(new Set([...prev, ...idStrings])))
        for (const id of idStrings) {
          setJobStatus((s) => ({ ...s, [id]: 'queued' }))
        }
      }
      const queued = rec && typeof rec.queued === 'number' ? rec.queued : idStrings.length
      log(`큐 등록: 작업 ${String(queued)}개 · jobId ${idStrings.length}개`)
      if (rec?.noNewJobs === true) {
        log(String(rec.message ?? '신규 작업 없음'))
      }
      if (err && !rec?.success) {
        throw new Error(err)
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setRunError(msg)
      log(`실행 오류: ${msg}`)
    } finally {
      setBusy(false)
    }
  }, [
    workspaceReady,
    inputPath,
    outputPath,
    prefixPrompt,
    videosPerClip,
    idleTargetCount,
    targetClothing,
    targetEmotions,
    ignoreExistingOutput,
    generateIdle,
    duration,
    aspectRatio,
    log,
  ])

  const handleRunSpeakOnly = useCallback(async () => {
    if (!workspaceReady || !inputPath || !outputPath) {
      setRunError('캐릭터·스팟을 선택하고, 감정별 이미지·일반 영상 폴더가 있어야 합니다.')
      return
    }
    const prompt = prefixPrompt.trim()
    if (!prompt) {
      setRunError('접두 프롬프트를 입력하세요.')
      return
    }
    const clips = Math.max(1, Math.min(5, Number(speakOnlyClips) || 1))
    const dur = Math.max(1, Math.min(60, Number(speakOnlyDuration) || 8))
    const emotion = speakOnlyEmotion
    const handVariant = emotion === 'Neutral' ? speakOnlyHandVariant : false
    setRunError(null)
    setBusy(true)
    try {
      const overrides = {
        videosPerClip: clips,
        idleTargetCount,
        targetClothing: speakOnlyClothing,
        targetEmotions: [emotion],
        ignoreExistingOutput: true,
        generateIdle: false,
        speakOnlyEmotion: emotion,
        speakOnlyHandVariant: handVariant,
      }
      const body = {
        folderPairs: [
          {
            inputPath,
            outputPath,
            prompt,
            ...overrides,
            endpointIndex: 0,
          },
        ],
        prefixPrompt: '',
        ...overrides,
        outputRootPath: '',
        autoOutputByCharacter: false,
        duration: dur,
        aspectRatio,
        watermark: false,
        endpointIndex: 0,
      }
      const { ok, status, data } = await generalVideoAutomationClient.run(body)
      const rec = pickRecord(data)
      const err = rec && typeof rec.error === 'string' ? rec.error : null
      const jobIds = rec && Array.isArray(rec.jobIds) ? rec.jobIds : []
      const idStrings = jobIds.filter((id): id is string => typeof id === 'string')
      if (!ok) {
        throw new Error(err || `실행 실패 HTTP ${status}`)
      }
      if (idStrings.length > 0) {
        setTrackedIds((prev) => Array.from(new Set([...prev, ...idStrings])))
        for (const id of idStrings) {
          setJobStatus((s) => ({ ...s, [id]: 'queued' }))
        }
      }
      const queued =
        rec && typeof rec.queued === 'number' ? rec.queued : idStrings.length
      const variantLabel =
        emotion === 'Neutral' ? (handVariant ? ' · hand' : ' · plain') : ''
      log(
        `${emotion} speaknatural 전용 큐 등록: 작업 ${String(queued)}개 · jobId ${idStrings.length}개 (${dur}초 · 클립 ${clips}개${variantLabel})`,
      )
      if (rec?.noNewJobs === true) {
        log(String(rec.message ?? '신규 작업 없음'))
      }
      if (err && !rec?.success) {
        throw new Error(err)
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setRunError(msg)
      log(`speaknatural 전용 실행 오류: ${msg}`)
    } finally {
      setBusy(false)
    }
  }, [
    workspaceReady,
    inputPath,
    outputPath,
    prefixPrompt,
    speakOnlyClips,
    speakOnlyDuration,
    speakOnlyEmotion,
    speakOnlyClothing,
    speakOnlyHandVariant,
    idleTargetCount,
    aspectRatio,
    log,
  ])

  useEffect(() => {
    if (trackedIds.length === 0) return

    let cancelled = false
    const tick = async () => {
      try {
        const updates: Record<string, string> = {}
        await Promise.all(
          trackedIds.map(async (id) => {
            const { ok, data } = await generalVideoAutomationClient.getJob(id)
            if (!ok) return
            const rec = pickRecord(data)
            if (!rec) return
            const st =
              typeof rec.status === 'string' ? rec.status : 'unknown'
            updates[id] = st
          }),
        )
        if (!cancelled && Object.keys(updates).length > 0) {
          setJobStatus((prev) => ({ ...prev, ...updates }))
        }
      } catch {
        /** ignore */
      }
    }
    void tick()
    const t = setInterval(() => void tick(), POLL_MS)
    return () => {
      cancelled = true
      clearInterval(t)
    }
  }, [trackedIds])

  const pendingCount = useMemo(
    () =>
      trackedIds.filter((id) => isJobPending(jobStatus[id])).length,
    [trackedIds, jobStatus],
  )

  const { setActivity } = useLiveHerActivity()
  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (scanning) {
      setActivity('generalVideoAuto', { title: '입력 스캔', phase: 'running', ...ws })
      return
    }
    if (busy) {
      setActivity('generalVideoAuto', {
        title: 'Seedance 큐 등록',
        phase: 'running',
        ...ws,
      })
      return
    }
    if (stopBusy) {
      setActivity('generalVideoAuto', { title: '큐 중지', phase: 'running', ...ws })
      return
    }
    if (trackedIds.length > 0) {
      const pending = pendingCount
      const done = trackedIds.length - pending
      setActivity('generalVideoAuto', {
        title: 'Seedance 자동화',
        phase: pending > 0 ? 'running' : 'done',
        done,
        total: trackedIds.length,
        detail: `${pending}건 대기/진행`,
        ...ws,
      })
    } else {
      setActivity('generalVideoAuto', null)
    }
  }, [
    scanning,
    busy,
    stopBusy,
    trackedIds,
    pendingCount,
    character,
    spot,
    setActivity,
  ])

  const handleStopQueues = useCallback(async () => {
    if (pendingCount < 1) return
    if (
      !window.confirm(
        'Seedance 자동화 큐를 중지할까요? 대기 중인 작업은 제거되고, 진행 중인 작업에는 중단 요청이 걸립니다.',
      )
    ) {
      return
    }
    setStopBusy(true)
    try {
      const { ok, data } = await generalVideoAutomationClient.queueControl({
        action: 'stop',
      })
      const rec = pickRecord(data)
      const err =
        rec && typeof rec.error === 'string' ? rec.error : null
      if (!ok) {
        throw new Error(err || 'queue-control 실패')
      }
      const msg =
        rec && typeof rec.message === 'string' ? rec.message : '큐 중지 요청 완료'
      log(msg)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      log(`중지 요청 오류: ${msg}`)
      setRunError(msg)
    } finally {
      setStopBusy(false)
    }
  }, [pendingCount, log])

  return (
    <section className="panel">
      <p className="sub hint" style={{ margin: 0 }}>
        auto-comfy Seedance 「일반 영상」 자동화와 동일한 Pose × (Clothed/Naked) × 감정
        폴더 레이아웃을 사용합니다. Speak/전환 클립의{' '}
        <strong>첫 프레임은 항상 Neutral 이미지</strong>만 쓰도록 LiveHer 백엔드가{' '}
        <code>neutralOnlyFirstFrame</code> 을 강제합니다. 영상 생성은 같은 LiveHer API(
        <code>/api/liveher/seedance</code>)의 BytePlus Seedance 큐를 씁니다 — 별도 auto-comfy
        서버는 필요 없습니다. 환경 변수 <code>ARK_API_KEY</code>·
        <code>BYTEPLUS_API_BASE</code>·<code>SEEDANCE_MODEL_ID_*</code> 는 LiveHer 백엔드
        프로세스에 설정하세요.
      </p>

      <div className="form" style={{ marginTop: '0.75rem' }}>
        <label className="field">
          <span>입력 폴더 (감정별 이미지)</span>
          <input type="text" value={inputPath} readOnly placeholder="작업 공간 필요" />
        </label>
        <label className="field">
          <span>출력 폴더 (일반 영상)</span>
          <input type="text" value={outputPath} readOnly placeholder="작업 공간 필요" />
        </label>

        <label className="field">
          <span>접두 프롬프트 (행 프롬프트 — 포즈·감정 템플릿 앞에 붙음)</span>
          <textarea
            value={prefixPrompt}
            onChange={(e) => setPrefixPrompt(e.target.value)}
            rows={3}
            disabled={busy}
          />
        </label>

        <label className="field">
          <span>클립당 영상 수 (1–5)</span>
          <input
            type="number"
            min={1}
            max={5}
            value={videosPerClip}
            onChange={(e) =>
              setVideosPerClip(Math.max(1, Math.min(5, Number(e.target.value) || 1)))
            }
            disabled={busy}
          />
        </label>

        <label className="field">
          <span>Idle 타깃 (idleTargetCount, auto-comfy와 동일)</span>
          <input
            type="number"
            min={1}
            max={5}
            value={idleTargetCount}
            onChange={(e) =>
              setIdleTargetCount(Math.max(1, Math.min(5, Number(e.target.value) || 1)))
            }
            disabled={busy}
          />
        </label>

        <label className="field">
          <span>의상 필터</span>
          <select
            value={targetClothing}
            onChange={(e) => setTargetClothing(e.target.value as TargetClothing)}
            disabled={busy}
          >
            <option value="all">all</option>
            <option value="clothed">clothed</option>
            <option value="naked">naked</option>
          </select>
        </label>

        <div className="field">
          <span>감정 포함 (Neutral 없으면 idle 미생성)</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {AUTOMATION_EMOTIONS.map((e) => (
              <label key={e} style={{ display: 'inline-flex', gap: 4 }}>
                <input
                  type="checkbox"
                  checked={targetEmotions.includes(e)}
                  onChange={() => toggleEmotion(e)}
                  disabled={busy}
                />
                {e}
              </label>
            ))}
          </div>
        </div>

        <label
          className="field"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
        >
          <input
            type="checkbox"
            checked={generateIdle}
            onChange={(e) => setGenerateIdle(e.target.checked)}
            disabled={busy || !targetEmotions.includes('Neutral')}
          />
          <span>
            Idle 생성 (Neutral 선택 시) — 끄면 Neutral을 선택해도 idle 영상은 만들지 않고
            speak/전환만 생성
          </span>
        </label>

        <label className="field">
          <span>길이(초)</span>
          <input
            type="number"
            min={1}
            max={60}
            value={duration}
            onChange={(e) =>
              setDuration(Math.max(1, Math.min(60, Number(e.target.value) || 5)))
            }
            disabled={busy}
          />
        </label>

        <label className="field">
          <span>화면 비율</span>
          <input
            type="text"
            value={aspectRatio}
            onChange={(e) => setAspectRatio(e.target.value)}
            disabled={busy}
            placeholder="9:16"
          />
        </label>

        <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <input
            type="checkbox"
            checked={ignoreExistingOutput}
            onChange={(e) => setIgnoreExistingOutput(e.target.checked)}
            disabled={busy}
          />
          <span>기존 출력 무시 (스캔 시 카운트 리셋)</span>
        </label>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => void handleScan()}
            disabled={scanning || busy || !inputPath}
          >
            {scanning ? '스캔 중…' : '스캔 (예상 작업 수)'}
          </button>
          <button
            type="button"
            onClick={() => void handleRun()}
            disabled={busy || scanning || !inputPath || !outputPath}
          >
            {busy ? '전송 중…' : 'Seedance 큐에 실행'}
          </button>
          <button
            type="button"
            onClick={() => void handleStopQueues()}
            disabled={
              stopBusy ||
              scanning ||
              busy ||
              pendingCount < 1
            }
          >
            {stopBusy ? '중지 요청 중…' : '큐 중지'}
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            gap: '0.5rem',
            flexWrap: 'wrap',
            alignItems: 'center',
            marginTop: '0.25rem',
            paddingTop: '0.5rem',
            borderTop: '1px solid rgba(255,255,255,0.12)',
          }}
        >
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <input
              type="checkbox"
              checked={speakOnlyEnabled}
              onChange={(e) => setSpeakOnlyEnabled(e.target.checked)}
              disabled={busy || scanning}
            />
            <span>speaknatural 전용 큐</span>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12 }}>감정</span>
            <select
              value={speakOnlyEmotion}
              onChange={(e) => setSpeakOnlyEmotion(e.target.value)}
              disabled={!speakOnlyEnabled || busy || scanning}
            >
              {AUTOMATION_EMOTIONS.map((e) => (
                <option key={e} value={e}>
                  {e}
                </option>
              ))}
            </select>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12 }}>의상</span>
            <select
              value={speakOnlyClothing}
              onChange={(e) =>
                setSpeakOnlyClothing(e.target.value as TargetClothing)
              }
              disabled={!speakOnlyEnabled || busy || scanning}
            >
              <option value="all">all</option>
              <option value="clothed">clothed</option>
              <option value="naked">naked</option>
            </select>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12 }}>손 동작</span>
            <select
              value={speakOnlyHandVariant ? 'hand' : 'plain'}
              onChange={(e) => setSpeakOnlyHandVariant(e.target.value === 'hand')}
              disabled={
                !speakOnlyEnabled ||
                busy ||
                scanning ||
                speakOnlyEmotion !== 'Neutral'
              }
            >
              <option value="plain">plain</option>
              <option value="hand">hand</option>
            </select>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12 }}>클립 수</span>
            <select
              value={speakOnlyClips}
              onChange={(e) =>
                setSpeakOnlyClips(
                  Math.max(1, Math.min(5, Number(e.target.value) || 1)),
                )
              }
              disabled={!speakOnlyEnabled || busy || scanning}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12 }}>길이(초)</span>
            <input
              type="number"
              min={1}
              max={60}
              value={speakOnlyDuration}
              onChange={(e) =>
                setSpeakOnlyDuration(
                  Math.max(1, Math.min(60, Number(e.target.value) || 8)),
                )
              }
              disabled={!speakOnlyEnabled || busy || scanning}
              style={{ width: 64 }}
            />
          </label>
          <button
            type="button"
            onClick={() => void handleRunSpeakOnly()}
            disabled={
              !speakOnlyEnabled ||
              busy ||
              scanning ||
              !inputPath ||
              !outputPath
            }
          >
            {busy ? '전송 중…' : '전용 큐 등록'}
          </button>
        </div>

        {scanError && <p className="err">{scanError}</p>}
        {scanBackendHint && <p className="err">{scanBackendHint}</p>}
        {runError && <p className="err">{runError}</p>}

        {scanSummary && (
          <pre className="meta" style={{ whiteSpace: 'pre-wrap' }}>
            {scanSummary}
          </pre>
        )}

        {trackedIds.length > 0 && (
          <div className="meta">
            <div>
              추적 중 job: <strong>{trackedIds.length}</strong> · 대기/진행:{' '}
              <strong>{pendingCount}</strong>
            </div>
            <ul style={{ margin: '0.25rem 0 0 1rem', fontSize: 12 }}>
              {trackedIds.slice(-24).map((id) => (
                <li key={id}>
                  <code>{id.slice(0, 40)}</code> —{' '}
                  <code>{jobStatus[id] ?? '…'}</code>
                </li>
              ))}
            </ul>
          </div>
        )}

        {scanJson && (
          <details style={{ marginTop: '0.5rem' }}>
            <summary>스캔 JSON</summary>
            <pre
              style={{
                maxHeight: 200,
                overflow: 'auto',
                fontSize: 11,
                background: '#0b0b0b',
                color: '#cfcfcf',
                padding: 8,
              }}
            >
              {scanJson}
            </pre>
          </details>
        )}

        {logs.length > 0 && (
          <details open style={{ marginTop: '0.5rem' }}>
            <summary>로그</summary>
            <pre
              style={{
                maxHeight: 200,
                overflow: 'auto',
                background: '#0b0b0b',
                color: '#cfcfcf',
                padding: 8,
                fontSize: 11,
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
