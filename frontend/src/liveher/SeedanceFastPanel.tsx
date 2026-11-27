import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { runSeedanceFast } from '../api/seedanceFastClient'
import { useWorkspace } from '../context/WorkspaceContext'
import {
  formatActivityWorkspaceLabel,
  useLiveHerActivity,
} from '../context/LiveHerActivityContext'

type ImageMode = 'frames' | 'reference'
type LastFrameSource = 'same' | 'custom'

interface RefImage {
  id: string
  file: File
  url: string
}

const MAX_REFERENCE_IMAGES = 9
const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/bmp'

const thumbStyle = {
  width: 96,
  height: 96,
  objectFit: 'contain' as const,
  borderRadius: 6,
  border: '1px solid #333',
  background: '#111',
}

function newRefImage(file: File): RefImage {
  return {
    id: crypto.randomUUID(),
    file,
    url: URL.createObjectURL(file),
  }
}

export default function SeedanceFastPanel() {
  const { character, spot } = useWorkspace()
  const { setActivity } = useLiveHerActivity()

  const [imageMode, setImageMode] = useState<ImageMode>('reference')
  const [generateAudio, setGenerateAudio] = useState(true)
  const [prompt, setPrompt] = useState('')
  const [duration, setDuration] = useState(5)
  const [ratio, setRatio] = useState<'9:16' | '4:3'>('9:16')

  const [firstFile, setFirstFile] = useState<File | null>(null)
  const [useLastFrame, setUseLastFrame] = useState(true)
  const [lastFrameSource, setLastFrameSource] = useState<LastFrameSource>('same')
  const [lastFile, setLastFile] = useState<File | null>(null)

  const [refImages, setRefImages] = useState<RefImage[]>([])
  const refImagesRef = useRef(refImages)
  refImagesRef.current = refImages

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [elapsedLabel, setElapsedLabel] = useState<string | null>(null)
  const [taskId, setTaskId] = useState<string | null>(null)
  const [videoBlobUrl, setVideoBlobUrl] = useState<string | null>(null)
  const videoBlobUrlRef = useRef<string | null>(null)
  videoBlobUrlRef.current = videoBlobUrl

  const firstPreviewUrl = useMemo(
    () => (firstFile ? URL.createObjectURL(firstFile) : null),
    [firstFile],
  )
  useEffect(() => {
    return () => {
      if (firstPreviewUrl) URL.revokeObjectURL(firstPreviewUrl)
    }
  }, [firstPreviewUrl])

  const lastPreviewUrl = useMemo(
    () => (lastFile ? URL.createObjectURL(lastFile) : null),
    [lastFile],
  )
  useEffect(() => {
    return () => {
      if (lastPreviewUrl) URL.revokeObjectURL(lastPreviewUrl)
    }
  }, [lastPreviewUrl])

  useEffect(() => {
    return () => {
      for (const item of refImagesRef.current) URL.revokeObjectURL(item.url)
      if (videoBlobUrlRef.current) URL.revokeObjectURL(videoBlobUrlRef.current)
    }
  }, [])

  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (busy) {
      setActivity('seedanceFast', {
        title: 'Seedance 2.0 Fast',
        phase: 'running',
        ...ws,
      })
      return
    }
    if (videoBlobUrl) {
      setActivity('seedanceFast', {
        title: 'Seedance 2.0 Fast',
        phase: 'done',
        detail: taskId ? `task ${taskId}` : undefined,
        ...ws,
      })
    } else if (error) {
      setActivity('seedanceFast', {
        title: 'Seedance 2.0 Fast',
        phase: 'error',
        detail: error,
        ...ws,
      })
    } else {
      setActivity('seedanceFast', null)
    }
  }, [busy, videoBlobUrl, taskId, error, character, spot, setActivity])

  const dropRefImage = useCallback((id: string) => {
    setRefImages((prev) => {
      const target = prev.find((item) => item.id === id)
      if (target) URL.revokeObjectURL(target.url)
      return prev.filter((item) => item.id !== id)
    })
  }, [])

  const moveRefImage = useCallback((index: number, dir: -1 | 1) => {
    setRefImages((prev) => {
      const next = index + dir
      if (next < 0 || next >= prev.length) return prev
      const copy = prev.slice()
      const [item] = copy.splice(index, 1)
      copy.splice(next, 0, item)
      return copy
    })
  }, [])

  const addRefImages = useCallback((files: FileList | null) => {
    if (!files || files.length === 0) return
    const room = MAX_REFERENCE_IMAGES - refImagesRef.current.length
    if (room <= 0) {
      setError(`레퍼런스 이미지는 최대 ${MAX_REFERENCE_IMAGES}장입니다.`)
      return
    }
    const incoming = Array.from(files)
    const added = incoming.slice(0, room).map(newRefImage)
    setRefImages((prev) => [...prev, ...added])
    setError(
      incoming.length > room
        ? `최대 ${MAX_REFERENCE_IMAGES}장까지입니다. ${added.length}장만 추가했습니다.`
        : null,
    )
  }, [])

  const handleRun = useCallback(async () => {
    setError(null)
    const text = prompt.trim()
    if (!text) {
      setError('프롬프트를 입력하세요.')
      return
    }
    if (imageMode === 'frames' && !firstFile) {
      setError('첫 프레임 이미지를 선택하세요.')
      return
    }
    if (
      imageMode === 'frames' &&
      useLastFrame &&
      lastFrameSource === 'custom' &&
      !lastFile
    ) {
      setError('끝 프레임 이미지를 선택하세요.')
      return
    }
    if (imageMode === 'reference' && refImages.length === 0) {
      setError('레퍼런스 이미지를 1장 이상 첨부하세요.')
      return
    }

    if (videoBlobUrl) {
      URL.revokeObjectURL(videoBlobUrl)
      setVideoBlobUrl(null)
      setTaskId(null)
    }

    const fd = new FormData()
    fd.append('prompt', text)
    fd.append('duration', String(duration))
    fd.append('seedanceRatio', ratio)
    fd.append('imageMode', imageMode)
    fd.append('generateAudio', generateAudio ? 'true' : 'false')
    if (imageMode === 'reference') {
      for (const item of refImages) fd.append('images', item.file)
    } else {
      fd.append('image', firstFile as File)
      fd.append('useLastFrame', useLastFrame ? 'true' : 'false')
      fd.append('lastFrameSource', lastFrameSource)
      if (useLastFrame && lastFrameSource === 'custom' && lastFile) {
        fd.append('lastImage', lastFile)
      }
    }

    setBusy(true)
    setElapsedLabel(null)
    const t0 = performance.now()
    try {
      const { blob, taskId: id } = await runSeedanceFast(fd)
      setVideoBlobUrl(URL.createObjectURL(blob))
      setTaskId(id)
      const ms = performance.now() - t0
      setElapsedLabel(
        ms < 60_000
          ? `${(ms / 1000).toFixed(1)}초`
          : `${Math.floor(ms / 60_000)}분 ${((ms % 60_000) / 1000).toFixed(0)}초`,
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : '생성 실패')
    } finally {
      setBusy(false)
    }
  }, [
    duration,
    firstFile,
    generateAudio,
    imageMode,
    lastFile,
    lastFrameSource,
    prompt,
    ratio,
    refImages,
    useLastFrame,
    videoBlobUrl,
  ])

  return (
    <section className="panel">
      <p className="sub hint" style={{ margin: 0 }}>
        BytePlus <strong>Seedance 2.0 Fast</strong>만 호출합니다. 해상도 720p, 워터마크
        없음이며 모델·엔드포인트는 기존 <code>SEEDANCE_MODEL</code> /{' '}
        <code>ARK_API_KEY</code>를 그대로 씁니다. 소리는 아래에서 켜고 끌 수 있고, 기본은
        켜져 있습니다. 길이는 4–15초입니다.
      </p>

      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          void handleRun()
        }}
      >
        <fieldset className="mode-toggle">
          <legend>이미지 입력</legend>
          <label>
            <input
              type="radio"
              name="seedance-image-mode"
              checked={imageMode === 'frames'}
              disabled={busy}
              onChange={() => setImageMode('frames')}
            />
            첫 프레임 / 끝 프레임
          </label>
          <label>
            <input
              type="radio"
              name="seedance-image-mode"
              checked={imageMode === 'reference'}
              disabled={busy}
              onChange={() => setImageMode('reference')}
            />
            레퍼런스 이미지
          </label>
        </fieldset>

        {imageMode === 'frames' ? (
          <>
            <label className="field">
              <span>첫 프레임</span>
              <input
                type="file"
                accept={IMAGE_ACCEPT}
                disabled={busy}
                onChange={(e) => {
                  setFirstFile(e.target.files?.[0] ?? null)
                  setError(null)
                }}
              />
            </label>
            {firstPreviewUrl && (
              <div className="field">
                <span className="meta">첫 프레임 미리보기</span>
                <img src={firstPreviewUrl} alt="첫 프레임" style={thumbStyle} />
              </div>
            )}
            <label className="field field-checkbox">
              <input
                type="checkbox"
                checked={useLastFrame}
                disabled={busy}
                onChange={(e) => setUseLastFrame(e.target.checked)}
              />
              <span>끝 프레임 사용 (끄면 첫 프레임만)</span>
            </label>
            {useLastFrame && (
              <fieldset className="mode-toggle">
                <legend>끝 프레임</legend>
                <label>
                  <input
                    type="radio"
                    name="seedance-last-src"
                    checked={lastFrameSource === 'same'}
                    disabled={busy}
                    onChange={() => setLastFrameSource('same')}
                  />
                  첫 프레임과 같은 이미지
                </label>
                <label>
                  <input
                    type="radio"
                    name="seedance-last-src"
                    checked={lastFrameSource === 'custom'}
                    disabled={busy}
                    onChange={() => setLastFrameSource('custom')}
                  />
                  다른 이미지
                </label>
              </fieldset>
            )}
            {useLastFrame && lastFrameSource === 'custom' && (
              <>
                <label className="field">
                  <span>끝 프레임</span>
                  <input
                    type="file"
                    accept={IMAGE_ACCEPT}
                    disabled={busy}
                    onChange={(e) => {
                      setLastFile(e.target.files?.[0] ?? null)
                      setError(null)
                    }}
                  />
                </label>
                {lastPreviewUrl && (
                  <div className="field">
                    <span className="meta">끝 프레임 미리보기</span>
                    <img src={lastPreviewUrl} alt="끝 프레임" style={thumbStyle} />
                  </div>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <p className="meta" style={{ margin: 0 }}>
              먼저 첨부한 이미지가 <strong>Image 1</strong>입니다. 그 다음이 Image 2,
              Image 3 순서로 요청에 들어갑니다. 프롬프트에서는 이 번호로 지정하세요
              (예: Image 1). 최대 {MAX_REFERENCE_IMAGES}장입니다.
            </p>
            <label className="field">
              <span>레퍼런스 이미지 추가 ({refImages.length}/{MAX_REFERENCE_IMAGES})</span>
              <input
                type="file"
                accept={IMAGE_ACCEPT}
                multiple
                disabled={busy || refImages.length >= MAX_REFERENCE_IMAGES}
                onChange={(e) => {
                  addRefImages(e.target.files)
                  e.target.value = ''
                }}
              />
            </label>
            {refImages.length > 0 && (
              <ul
                style={{
                  listStyle: 'none',
                  margin: 0,
                  padding: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.6rem',
                }}
              >
                {refImages.map((item, index) => (
                  <li
                    key={item.id}
                    style={{
                      display: 'flex',
                      gap: '0.75rem',
                      alignItems: 'center',
                    }}
                  >
                    <img
                      src={item.url}
                      alt={`Image ${index + 1}`}
                      style={thumbStyle}
                    />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <strong>Image {index + 1}</strong>
                      <span className="meta">{item.file.name}</span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="preset-btn"
                          disabled={busy || index === 0}
                          onClick={() => moveRefImage(index, -1)}
                        >
                          위로
                        </button>
                        <button
                          type="button"
                          className="preset-btn"
                          disabled={busy || index === refImages.length - 1}
                          onClick={() => moveRefImage(index, 1)}
                        >
                          아래로
                        </button>
                        <button
                          type="button"
                          className="preset-btn"
                          disabled={busy}
                          onClick={() => dropRefImage(item.id)}
                        >
                          빼기
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        <label className="field">
          <span>프롬프트</span>
          <textarea
            value={prompt}
            disabled={busy}
            rows={6}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              imageMode === 'reference'
                ? '예: Image 1의 인물이 Image 2의 장소에서 걸어온다.'
                : '영상에서 일어날 일을 적으세요.'
            }
          />
        </label>

        <label className="field field-checkbox">
          <input
            type="checkbox"
            checked={generateAudio}
            disabled={busy}
            onChange={(e) => setGenerateAudio(e.target.checked)}
          />
          <span>소리 생성 (Generate videos with audio)</span>
        </label>

        <label className="field">
          <span>길이 (초, 4–15)</span>
          <input
            type="number"
            min={4}
            max={15}
            value={duration}
            disabled={busy}
            onChange={(e) => {
              const n = Number(e.target.value)
              setDuration(
                Number.isFinite(n) ? Math.max(4, Math.min(15, Math.floor(n))) : 5,
              )
            }}
          />
        </label>

        <label className="field">
          <span>비율</span>
          <select
            value={ratio}
            disabled={busy}
            onChange={(e) => setRatio(e.target.value === '4:3' ? '4:3' : '9:16')}
          >
            <option value="9:16">720p · 9:16 (720×1280)</option>
            <option value="4:3">720p · 4:3 (1112×834)</option>
          </select>
        </label>

        <button type="submit" disabled={busy}>
          {busy ? '생성 중… (수 분 걸릴 수 있음)' : '영상 생성'}
        </button>
        {videoBlobUrl && (
          <a
            className="preset-btn"
            href={videoBlobUrl}
            download={`seedance-fast-${Date.now()}.mp4`}
            style={{ alignSelf: 'flex-start', textDecoration: 'none' }}
          >
            MP4 다운로드
          </a>
        )}

        {(elapsedLabel || taskId) && (
          <p className="meta" style={{ margin: 0 }}>
            {elapsedLabel ? (
              <>
                소요 시간: <strong>{elapsedLabel}</strong>
              </>
            ) : null}
            {elapsedLabel && taskId ? ' · ' : null}
            {taskId ? (
              <>
                task <code>{taskId}</code>
              </>
            ) : null}
          </p>
        )}

        {error && <p className="err">{error}</p>}

        {videoBlobUrl && (
          <div className="field">
            <span>결과 미리보기</span>
            <video
              key={videoBlobUrl}
              src={videoBlobUrl}
              controls
              style={{ maxWidth: '100%', maxHeight: 480, borderRadius: 8 }}
            />
          </div>
        )}
      </form>
    </section>
  )
}
