import { useCallback, useEffect, useMemo, useState } from 'react'
import { runAdultVideoSingle } from '../api/adultVideoSingleClient'
import type { AdultWanI2vModel } from '../api/adultVideoBatchClient'

type AdultSingleI2vModel = AdultWanI2vModel | 'seedance'
import { useWorkspace } from '../context/WorkspaceContext'
import {
  useLiveHerActivity,
  formatActivityWorkspaceLabel,
} from '../context/LiveHerActivityContext'
import type { LiveHerPresetFields } from '../types/characterPreset'

interface Props {
  presetFields: LiveHerPresetFields
}

export default function AdultVideoSinglePanel({ presetFields }: Props) {
  const { character, spot } = useWorkspace()
  const { setActivity } = useLiveHerActivity()

  const [prefixPrompt, setPrefixPrompt] = useState(
    () => presetFields.characterPrefix?.trim() ?? '',
  )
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

  const [wanModel, setWanModel] = useState<AdultSingleI2vModel>('wan27')
  const [useLastFrame, setUseLastFrame] = useState(true)
  const [lastFrameSource, setLastFrameSource] = useState<'same' | 'custom'>(
    'same',
  )
  const [lastImageFile, setLastImageFile] = useState<File | null>(null)
  const [useNegativePrompt, setUseNegativePrompt] = useState(false)
  const [seedanceRatio, setSeedanceRatio] = useState<'9:16' | '4:3'>(
    '9:16',
  )
  const [duration, setDuration] = useState<number>(5)
  const [resolution, setResolution] = useState<'480p' | '720p' | '1080p'>(
    '720p',
  )

  const [poseKeys, setPoseKeys] = useState<string[]>([])
  const [poseName, setPoseName] = useState('')
  const [poseLoadError, setPoseLoadError] = useState<string | null>(null)

  const [imageFile, setImageFile] = useState<File | null>(null)
  const imagePreviewUrl = useMemo(
    () => (imageFile ? URL.createObjectURL(imageFile) : null),
    [imageFile],
  )
  useEffect(() => {
    return () => {
      if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl)
    }
  }, [imagePreviewUrl])

  const lastImagePreviewUrl = useMemo(
    () => (lastImageFile ? URL.createObjectURL(lastImageFile) : null),
    [lastImageFile],
  )
  useEffect(() => {
    return () => {
      if (lastImagePreviewUrl) URL.revokeObjectURL(lastImagePreviewUrl)
    }
  }, [lastImagePreviewUrl])

  const [videoBlobUrl, setVideoBlobUrl] = useState<string | null>(null)
  const [videoSeedLabel, setVideoSeedLabel] = useState<string | null>(null)
  useEffect(() => {
    return () => {
      if (videoBlobUrl) URL.revokeObjectURL(videoBlobUrl)
    }
  }, [videoBlobUrl])

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [elapsedLabel, setElapsedLabel] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/api/liveher/data/adult-video-prompts')
        const raw = await res.json()
        if (!res.ok) {
          throw new Error(
            (raw as { error?: string }).error ?? '포즈 목록을 불러오지 못했습니다',
          )
        }
        const keys = Object.keys(raw as Record<string, unknown>).filter(
          (k) => !k.startsWith('$'),
        )
        if (cancelled) return
        setPoseKeys(keys)
        setPoseLoadError(null)
      } catch (e) {
        if (!cancelled)
          setPoseLoadError(
            e instanceof Error ? e.message : '포즈 목록 로드 실패',
          )
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (poseKeys.length === 0) return
    setPoseName((prev) => (prev && poseKeys.includes(prev) ? prev : poseKeys[0]))
  }, [poseKeys])

  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (busy) {
      setActivity('adultVideoSingle', {
        title: '단일 성인 영상 생성',
        phase: 'running',
        ...ws,
      })
      return
    }
    if (videoBlobUrl) {
      setActivity('adultVideoSingle', {
        title: '단일 성인 영상',
        phase: 'done',
        detail: videoSeedLabel ? `seed ${videoSeedLabel}` : undefined,
        ...ws,
      })
    } else {
      setActivity('adultVideoSingle', null)
    }
  }, [
    busy,
    videoBlobUrl,
    videoSeedLabel,
    character,
    spot,
    setActivity,
  ])

  const downloadName = useMemo(() => {
    const safePose = poseName.replace(/[^a-zA-Z0-9가-힣_-]/g, '_') || 'pose'
    return `adult-single-${safePose}-${Date.now()}.mp4`
  }, [poseName])

  const handleRun = useCallback(async () => {
    setError(null)
    const pfx = prefixPrompt.trim()
    if (!pfx) {
      setError('접두 프롬프트를 입력하세요.')
      return
    }
    if (!imageFile) {
      setError('이미지를 선택하세요.')
      return
    }
    const pose = poseName.trim()
    if (!pose || !poseKeys.includes(pose)) {
      setError('포즈를 선택하세요.')
      return
    }

    if (videoBlobUrl) {
      URL.revokeObjectURL(videoBlobUrl)
      setVideoBlobUrl(null)
      setVideoSeedLabel(null)
    }

    const fd = new FormData()
    fd.append('image', imageFile)
    fd.append('poseName', pose)
    fd.append('prefixPrompt', pfx)
    fd.append('wanModel', wanModel)
    fd.append('duration', String(duration))
    fd.append('resolution', resolution)
    if (wanModel === 'seedance' || wanModel === 'wan22') {
      fd.append('useLastFrame', useLastFrame ? 'true' : 'false')
    }
    if (wanModel === 'wan22' && useLastFrame) {
      fd.append('lastFrameSource', lastFrameSource)
      if (lastFrameSource === 'custom') {
        if (!lastImageFile) {
          setError('last frame 이미지를 선택하세요.')
          return
        }
        fd.append('lastImage', lastImageFile)
      }
    }
    if (wanModel === 'seedance') {
      fd.append('useNegativePrompt', useNegativePrompt ? 'true' : 'false')
      fd.append('seedanceRatio', seedanceRatio)
    }

    setBusy(true)
    setElapsedLabel(null)
    const t0 = performance.now()
    try {
      const { blob, seed } = await runAdultVideoSingle(fd)
      const url = URL.createObjectURL(blob)
      setVideoBlobUrl(url)
      setVideoSeedLabel(seed)
      const ms = performance.now() - t0
      setElapsedLabel(
        ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}초`,
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : '생성 실패')
    } finally {
      setBusy(false)
    }
  }, [
    duration,
    imageFile,
    poseKeys,
    poseName,
    prefixPrompt,
    resolution,
    useLastFrame,
    lastFrameSource,
    lastImageFile,
    useNegativePrompt,
    seedanceRatio,
    videoBlobUrl,
    wanModel,
  ])

  return (
    <section className="panel">
      <p className="sub hint" style={{ margin: 0 }}>
        업로드한 <strong>이미지 1장</strong>으로 Wan <strong>2.2 Spicy</strong> /{' '}
        <strong>2.7 Spicy</strong> 또는 BytePlus <strong>Seedance 2.0 Fast</strong> I2V를
        1회 호출합니다 (<code>adult-video-prompts.json</code> 포즈 프롬프트). Seedance는
        720p, 무음, 워터마크 없음이며 비율은 9:16 또는 4:3을 고를 수 있습니다. Wan 2.2와 Seedance는 last
        frame에 같은 이미지를 넣을지 토글로 선택할 수 있습니다. 디스크에 자동 저장하지
        않으며, 아래에서 바로 재생·다운로드할 수 있습니다.
      </p>

      <div className="form" style={{ marginTop: '0.75rem' }}>
        <label className="field">
          <span>참조 이미지 (단일 장)</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/bmp"
            onChange={(e) => {
              setImageFile(e.target.files?.[0] ?? null)
              setError(null)
            }}
          />
        </label>

        {imagePreviewUrl && (
          <div className="field" style={{ marginTop: '0.5rem' }}>
            <span className="meta">업로드 미리보기</span>
            <img
              src={imagePreviewUrl}
              alt="입력"
              style={{
                maxWidth: 320,
                maxHeight: 320,
                objectFit: 'contain',
                borderRadius: 6,
                border: '1px solid #333',
              }}
            />
          </div>
        )}

        <label className="field">
          <span>I2V 포즈 (배치와 동일 JSON)</span>
          {poseLoadError ? (
            <p className="err">{poseLoadError}</p>
          ) : (
            <select
              value={poseKeys.includes(poseName) ? poseName : ''}
              onChange={(e) => setPoseName(e.target.value)}
              disabled={poseKeys.length === 0 || busy}
            >
              {poseKeys.length === 0 ? (
                <option value="">로딩 중…</option>
              ) : (
                poseKeys.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))
              )}
            </select>
          )}
        </label>

        <label className="field">
          <span>접두 프롬프트 (체형·캐릭터 일관 — 포즈 접미와 결합됩니다)</span>
          <textarea
            value={prefixPrompt}
            onChange={(e) => setPrefixPrompt(e.target.value)}
            rows={3}
            placeholder="예: 1girl, long hair, …"
          />
        </label>

        <label className="field">
          <span>I2V 모델</span>
          <select
            value={wanModel}
            disabled={busy}
            onChange={(e) => {
              const m = e.target.value as AdultSingleI2vModel
              setWanModel(m)
              if (m === 'seedance') {
                setResolution('720p')
                setDuration((prev) => Math.max(4, Math.min(15, prev)))
              } else if (m === 'wan27') {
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
            <option value="seedance">Seedance 2.0 Fast</option>
          </select>
        </label>

        <label className="field">
          <span>길이 (초)</span>
          {wanModel === 'wan22' ? (
            <select
              value={String(duration)}
              disabled={busy}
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
              min={wanModel === 'seedance' ? 4 : 2}
              max={15}
              value={duration}
              disabled={busy}
              onChange={(e) => {
                const n = Number(e.target.value)
                const min = wanModel === 'seedance' ? 4 : 2
                setDuration(
                  Number.isFinite(n)
                    ? Math.max(min, Math.min(15, Math.floor(n)))
                    : 5,
                )
              }}
            />
          )}
        </label>

        <label className="field">
          <span>해상도</span>
          {wanModel === 'seedance' ? (
            <select
              value={seedanceRatio}
              disabled={busy}
              onChange={(e) =>
                setSeedanceRatio(
                  e.target.value === '4:3' ? '4:3' : '9:16',
                )
              }
            >
              <option value="9:16">720p · 9:16 (720×1280)</option>
              <option value="4:3">720p · 4:3 (1112×834)</option>
            </select>
          ) : wanModel === 'wan22' ? (
            <select
              value={resolution === '1080p' ? '720p' : resolution}
              disabled={busy}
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
              disabled={busy}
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

        {(wanModel === 'seedance' || wanModel === 'wan22') && (
          <label
            className="field"
            style={{ display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <input
              type="checkbox"
              checked={useLastFrame}
              disabled={busy}
              onChange={(e) => setUseLastFrame(e.target.checked)}
            />
            <span>
              {wanModel === 'wan22'
                ? 'last frame 사용 (끄면 first frame만)'
                : 'last frame에 같은 이미지 넣기 (끄면 first frame만 사용)'}
            </span>
          </label>
        )}

        {wanModel === 'wan22' && useLastFrame && (
          <fieldset className="mode-toggle">
            <legend>Wan 2.2 last frame</legend>
            <label>
              <input
                type="radio"
                name="adult-last-src"
                checked={lastFrameSource === 'same'}
                disabled={busy}
                onChange={() => setLastFrameSource('same')}
              />
              첫 프레임과 같은 이미지
            </label>
            <label>
              <input
                type="radio"
                name="adult-last-src"
                checked={lastFrameSource === 'custom'}
                disabled={busy}
                onChange={() => setLastFrameSource('custom')}
              />
              다른 이미지
            </label>
          </fieldset>
        )}

        {wanModel === 'wan22' && useLastFrame && lastFrameSource === 'custom' && (
          <>
            <label className="field">
              <span>last frame 이미지</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/bmp"
                disabled={busy}
                onChange={(e) => {
                  setLastImageFile(e.target.files?.[0] ?? null)
                  setError(null)
                }}
              />
            </label>
            {lastImagePreviewUrl && (
              <div className="field" style={{ marginTop: '0.5rem' }}>
                <span className="meta">last frame 미리보기</span>
                <img
                  src={lastImagePreviewUrl}
                  alt="last frame"
                  style={{
                    maxWidth: 320,
                    maxHeight: 320,
                    objectFit: 'contain',
                    borderRadius: 6,
                    border: '1px solid #333',
                  }}
                />
              </div>
            )}
          </>
        )}

        {wanModel === 'seedance' && (
          <label
            className="field"
            style={{ display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <input
              type="checkbox"
              checked={useNegativePrompt}
              disabled={busy}
              onChange={(e) => setUseNegativePrompt(e.target.checked)}
            />
            <span>
              네거티브 프롬프트 넣기 (포즈 JSON의 negativePrompt를 텍스트에 이어 붙임)
            </span>
          </label>
        )}

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            disabled={busy || poseKeys.length === 0 || !poseName}
            onClick={() => void handleRun()}
          >
            {busy ? '생성 중… (수 분 걸릴 수 있음)' : '영상 생성'}
          </button>
          {videoBlobUrl && (
            <a className="preset-btn" href={videoBlobUrl} download={downloadName}>
              MP4 다운로드
            </a>
          )}
        </div>

        {(elapsedLabel || videoSeedLabel) && (
          <p className="meta" style={{ marginTop: 8 }}>
            {elapsedLabel ? (
              <>
                소요 시간: <strong>{elapsedLabel}</strong>
              </>
            ) : null}
            {elapsedLabel && videoSeedLabel ? ' · ' : null}
            {videoSeedLabel ? (
              <>
                시드 <code>{videoSeedLabel}</code>
              </>
            ) : null}
          </p>
        )}

        {error && <p className="err">{error}</p>}

        {videoBlobUrl && (
          <div className="field" style={{ marginTop: '0.75rem' }}>
            <span>결과 미리보기</span>
            <video
              key={videoBlobUrl}
              src={videoBlobUrl}
              controls
              playsInline
              style={{
                maxWidth: '100%',
                maxHeight: 480,
                borderRadius: 8,
                background: '#111',
              }}
            />
          </div>
        )}
      </div>
    </section>
  )
}
