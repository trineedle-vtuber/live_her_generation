import { useCallback, useEffect, useRef, useState } from 'react'
import { runWan30Prime } from '../api/wan30PrimeClient'
import { useWorkspace } from '../context/WorkspaceContext'
import {
  formatActivityWorkspaceLabel,
  useLiveHerActivity,
} from '../context/LiveHerActivityContext'

type Ratio = 'adaptive' | '16:9' | '4:3' | '1:1' | '3:4' | '9:16'
type Resolution = '1080p' | '2k' | '4k'

interface RefImage {
  id: string
  file: File
  url: string
}

interface UrlRow {
  id: string
  value: string
}

const MAX_IMAGES = 10
const MAX_VIDEOS = 5
const MAX_AUDIOS = 5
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

function emptyRow(): UrlRow {
  return { id: crypto.randomUUID(), value: '' }
}

export default function Wan30PrimePanel() {
  const { character, spot } = useWorkspace()
  const { setActivity } = useLiveHerActivity()

  const [prompt, setPrompt] = useState('')
  const [images, setImages] = useState<RefImage[]>([])
  const imagesRef = useRef(images)
  imagesRef.current = images
  const [videos, setVideos] = useState<UrlRow[]>([])
  const [audios, setAudios] = useState<UrlRow[]>([])
  const [resolution, setResolution] = useState<Resolution>('1080p')
  const [ratio, setRatio] = useState<Ratio>('adaptive')
  const [duration, setDuration] = useState(5)
  const [smartDuration, setSmartDuration] = useState(false)
  const [audio, setAudio] = useState(true)
  const [promptExtend, setPromptExtend] = useState(true)
  const [seed, setSeed] = useState('')

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [elapsedLabel, setElapsedLabel] = useState<string | null>(null)
  const [taskId, setTaskId] = useState<string | null>(null)
  const [resultSeed, setResultSeed] = useState<string | null>(null)
  const [videoBlobUrl, setVideoBlobUrl] = useState<string | null>(null)
  const videoBlobUrlRef = useRef<string | null>(null)
  videoBlobUrlRef.current = videoBlobUrl

  useEffect(() => {
    return () => {
      for (const item of imagesRef.current) URL.revokeObjectURL(item.url)
      if (videoBlobUrlRef.current) URL.revokeObjectURL(videoBlobUrlRef.current)
    }
  }, [])

  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (busy) {
      setActivity('wan30Prime', {
        title: 'Wan 3.0 Prime',
        phase: 'running',
        ...ws,
      })
      return
    }
    if (videoBlobUrl) {
      setActivity('wan30Prime', {
        title: 'Wan 3.0 Prime',
        phase: 'done',
        detail: resultSeed ? `seed ${resultSeed}` : undefined,
        ...ws,
      })
    } else if (error) {
      setActivity('wan30Prime', {
        title: 'Wan 3.0 Prime',
        phase: 'error',
        detail: error,
        ...ws,
      })
    } else {
      setActivity('wan30Prime', null)
    }
  }, [busy, videoBlobUrl, resultSeed, error, character, spot, setActivity])

  const addImages = useCallback((files: FileList | null) => {
    if (!files || files.length === 0) return
    const room = MAX_IMAGES - imagesRef.current.length
    if (room <= 0) {
      setError(`레퍼런스 이미지는 최대 ${MAX_IMAGES}장입니다.`)
      return
    }
    const incoming = Array.from(files)
    const added = incoming.slice(0, room).map(newRefImage)
    setImages((prev) => [...prev, ...added])
    setError(
      incoming.length > room
        ? `최대 ${MAX_IMAGES}장까지입니다. ${added.length}장만 추가했습니다.`
        : null,
    )
  }, [])

  const dropImage = useCallback((id: string) => {
    setImages((prev) => {
      const target = prev.find((item) => item.id === id)
      if (target) URL.revokeObjectURL(target.url)
      return prev.filter((item) => item.id !== id)
    })
  }, [])

  const moveImage = useCallback((index: number, dir: -1 | 1) => {
    setImages((prev) => {
      const next = index + dir
      if (next < 0 || next >= prev.length) return prev
      const copy = prev.slice()
      const [item] = copy.splice(index, 1)
      copy.splice(next, 0, item)
      return copy
    })
  }, [])

  const handleRun = useCallback(async () => {
    setError(null)
    const text = prompt.trim()
    if (!text) {
      setError('프롬프트를 입력하세요.')
      return
    }
    const videoUrls = videos.map((row) => row.value.trim()).filter(Boolean)
    const audioUrls = audios.map((row) => row.value.trim()).filter(Boolean)
    if (images.length === 0 && videoUrls.length === 0 && audioUrls.length === 0) {
      setError('레퍼런스 이미지, 비디오, 오디오 중 하나 이상을 넣으세요.')
      return
    }
    const bad = [...videoUrls, ...audioUrls].find((u) => !/^https?:\/\//i.test(u))
    if (bad) {
      setError('레퍼런스 비디오와 오디오는 http(s) URL만 넣을 수 있습니다.')
      return
    }

    if (videoBlobUrl) {
      URL.revokeObjectURL(videoBlobUrl)
      setVideoBlobUrl(null)
      setTaskId(null)
      setResultSeed(null)
    }

    const fd = new FormData()
    fd.append('prompt', text)
    fd.append('resolution', resolution)
    fd.append('ratio', ratio)
    fd.append('duration', smartDuration ? '-1' : String(duration))
    fd.append('audio', audio ? 'true' : 'false')
    fd.append('promptExtend', promptExtend ? 'true' : 'false')
    if (seed.trim()) fd.append('seed', seed.trim())
    for (const item of images) fd.append('images', item.file)
    for (const url of videoUrls) fd.append('referenceVideos', url)
    for (const url of audioUrls) fd.append('referenceAudios', url)

    setBusy(true)
    setElapsedLabel(null)
    const t0 = performance.now()
    try {
      const out = await runWan30Prime(fd)
      setVideoBlobUrl(URL.createObjectURL(out.blob))
      setTaskId(out.taskId)
      setResultSeed(out.seed)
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
    audio,
    audios,
    duration,
    images,
    prompt,
    promptExtend,
    ratio,
    resolution,
    seed,
    smartDuration,
    videoBlobUrl,
    videos,
  ])

  return (
    <section className="panel">
      <p className="sub hint" style={{ margin: 0 }}>
        기존 MuleRouter <code>w3.0-video-pro</code> 엔드포인트에 레퍼런스 모드만
        보냅니다. 첫 프레임·끝 프레임은 넣지 않습니다. 먼저 첨부한 이미지가{' '}
        <strong>Image 1</strong>, 먼저 적은 비디오 URL이 <strong>Video 1</strong>,
        먼저 적은 오디오 URL이 <strong>Audio 1</strong>입니다. 비디오·오디오는
        URL만 가능합니다. 해상도는 1080p / 2K / 4K입니다.
      </p>

      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          void handleRun()
        }}
      >
        <label className="field">
          <span>레퍼런스 이미지 ({images.length}/{MAX_IMAGES})</span>
          <input
            type="file"
            accept={IMAGE_ACCEPT}
            multiple
            disabled={busy || images.length >= MAX_IMAGES}
            onChange={(e) => {
              addImages(e.target.files)
              e.target.value = ''
            }}
          />
        </label>
        {images.length > 0 && (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            {images.map((item, index) => (
              <li key={item.id} style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                <img src={item.url} alt={`Image ${index + 1}`} style={thumbStyle} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <strong>Image {index + 1}</strong>
                  <span className="meta">{item.file.name}</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="preset-btn" disabled={busy || index === 0} onClick={() => moveImage(index, -1)}>
                      위로
                    </button>
                    <button type="button" className="preset-btn" disabled={busy || index === images.length - 1} onClick={() => moveImage(index, 1)}>
                      아래로
                    </button>
                    <button type="button" className="preset-btn" disabled={busy} onClick={() => dropImage(item.id)}>
                      빼기
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}

        <UrlList
          title="레퍼런스 비디오"
          label="Video"
          rows={videos}
          max={MAX_VIDEOS}
          busy={busy}
          placeholder="https://… .mp4 또는 .mov"
          onChange={setVideos}
        />
        <UrlList
          title="레퍼런스 오디오"
          label="Audio"
          rows={audios}
          max={MAX_AUDIOS}
          busy={busy}
          placeholder="https://… .mp3 또는 .wav"
          onChange={setAudios}
        />

        <label className="field">
          <span>프롬프트</span>
          <textarea
            value={prompt}
            disabled={busy}
            rows={6}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="예: Image 1이 Video 1의 동작으로 걸어오고, Audio 1을 배경으로 쓴다."
          />
        </label>

        <label className="field field-checkbox">
          <input
            type="checkbox"
            checked={audio}
            disabled={busy}
            onChange={(e) => setAudio(e.target.checked)}
          />
          <span>소리 생성</span>
        </label>
        <label className="field field-checkbox">
          <input
            type="checkbox"
            checked={promptExtend}
            disabled={busy}
            onChange={(e) => setPromptExtend(e.target.checked)}
          />
          <span>프롬프트 확장 (끄면 적은 문장에 가깝게 생성)</span>
        </label>

        <label className="field">
          <span>해상도</span>
          <select
            value={resolution}
            disabled={busy}
            onChange={(e) => setResolution(e.target.value as Resolution)}
          >
            <option value="1080p">1080p</option>
            <option value="2k">2K</option>
            <option value="4k">4K</option>
          </select>
        </label>

        <label className="field">
          <span>비율</span>
          <select
            value={ratio}
            disabled={busy}
            onChange={(e) => setRatio(e.target.value as Ratio)}
          >
            <option value="adaptive">adaptive</option>
            <option value="16:9">16:9</option>
            <option value="4:3">4:3</option>
            <option value="1:1">1:1</option>
            <option value="3:4">3:4</option>
            <option value="9:16">9:16</option>
          </select>
        </label>

        <label className="field field-checkbox">
          <input
            type="checkbox"
            checked={smartDuration}
            disabled={busy}
            onChange={(e) => setSmartDuration(e.target.checked)}
          />
          <span>스마트 길이 (duration -1)</span>
        </label>
        {!smartDuration && (
          <label className="field">
            <span>길이 (초, 2–30)</span>
            <input
              type="number"
              min={2}
              max={30}
              value={duration}
              disabled={busy}
              onChange={(e) => {
                const n = Number(e.target.value)
                setDuration(Number.isFinite(n) ? Math.max(2, Math.min(30, Math.floor(n))) : 5)
              }}
            />
          </label>
        )}

        <label className="field">
          <span>시드 (비우면 자동)</span>
          <input
            type="text"
            inputMode="numeric"
            value={seed}
            disabled={busy}
            onChange={(e) => setSeed(e.target.value)}
            placeholder="비우면 서버에서 랜덤"
          />
        </label>

        <button type="submit" disabled={busy}>
          {busy ? '생성 중… (수 분 걸릴 수 있음)' : '영상 생성'}
        </button>
        {videoBlobUrl && (
          <a
            className="preset-btn"
            href={videoBlobUrl}
            download={`wan30-prime-${Date.now()}.mp4`}
            style={{ alignSelf: 'flex-start', textDecoration: 'none' }}
          >
            MP4 다운로드
          </a>
        )}

        {(elapsedLabel || resultSeed || taskId) && (
          <p className="meta" style={{ margin: 0 }}>
            {elapsedLabel ? (
              <>
                소요 시간: <strong>{elapsedLabel}</strong>
              </>
            ) : null}
            {elapsedLabel && resultSeed ? ' · ' : null}
            {resultSeed ? (
              <>
                시드 <code>{resultSeed}</code>
              </>
            ) : null}
            {taskId ? (
              <>
                {' '}
                · task <code>{taskId}</code>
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

function UrlList({
  title,
  label,
  rows,
  max,
  busy,
  placeholder,
  onChange,
}: {
  title: string
  label: string
  rows: UrlRow[]
  max: number
  busy: boolean
  placeholder: string
  onChange: (rows: UrlRow[]) => void
}) {
  const move = (index: number, dir: -1 | 1) => {
    const next = index + dir
    if (next < 0 || next >= rows.length) return
    const copy = rows.slice()
    const [item] = copy.splice(index, 1)
    copy.splice(next, 0, item)
    onChange(copy)
  }

  return (
    <div className="field">
      <span>
        {title} ({rows.length}/{max})
      </span>
      {rows.map((row, index) => (
        <div key={row.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <strong style={{ minWidth: 72 }}>{label} {index + 1}</strong>
          <input
            type="url"
            value={row.value}
            disabled={busy}
            placeholder={placeholder}
            onChange={(e) => {
              const copy = rows.slice()
              copy[index] = { ...row, value: e.target.value }
              onChange(copy)
            }}
          />
          <button type="button" className="preset-btn" disabled={busy || index === 0} onClick={() => move(index, -1)}>
            위로
          </button>
          <button type="button" className="preset-btn" disabled={busy || index === rows.length - 1} onClick={() => move(index, 1)}>
            아래로
          </button>
          <button
            type="button"
            className="preset-btn"
            disabled={busy}
            onClick={() => onChange(rows.filter((item) => item.id !== row.id))}
          >
            빼기
          </button>
        </div>
      ))}
      <button
        type="button"
        className="preset-btn"
        disabled={busy || rows.length >= max}
        style={{ alignSelf: 'flex-start' }}
        onClick={() => onChange([...rows, emptyRow()])}
      >
        {label} 추가
      </button>
    </div>
  )
}
