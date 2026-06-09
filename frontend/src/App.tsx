import { useCallback, useEffect, useMemo, useState } from 'react'
import './App.css'
import ComfyInstancesPanel from './components/ComfyInstancesPanel'
import { LiveHerActivityStrip } from './components/LiveHerActivityStrip'
import PresetPicker from './components/PresetPicker'
import WorkspaceFolderPanel from './components/WorkspaceFolderPanel'
import WorkspaceSelector from './components/WorkspaceSelector'
import { useWorkspace } from './context/WorkspaceContext'
import AdultVideoBatchPanel from './liveher/AdultVideoBatchPanel'
import AdultVideoSinglePanel from './liveher/AdultVideoSinglePanel'
import LiveHerGptImage2Panel from './liveher/LiveHerGptImage2Panel'
import {
  LiveHerAdultRefPanel,
  LiveHerFaceSwapPanel,
  LiveHerSeedreamPanel,
  LiveHerZitBasePanel,
} from './liveher/LiveHerPanels'
import { FACE_SWAP_SEEDREAM_PROMPT_DEFAULT } from './liveher/faceSwapDefaults'
import { saveFolderForPanel } from './liveher/outputLayout'
import type { CharacterPreset, LiveHerPresetFields } from './types/characterPreset'
import GeneralVideoAutomationPanel from './liveher/GeneralVideoAutomationPanel'
import LiveHerSeedream45Panel from './liveher/LiveHerSeedream45Panel'
import type { LiveHerTab } from './liveher/liveHerTabs'
import Wan26ImagePanel from './liveher/Wan26ImagePanel'
import {
  useLiveHerActivity,
  formatActivityWorkspaceLabel,
} from './context/LiveHerActivityContext'

function TabPanel({
  id,
  activeTab,
  mounted,
  children,
}: {
  id: LiveHerTab
  activeTab: LiveHerTab
  mounted: boolean
  children: React.ReactNode
}) {
  if (!mounted) return null
  const hidden = activeTab !== id
  return (
    <div
      role="tabpanel"
      id={`panel-${id}`}
      hidden={hidden}
      className="tab-panel"
      aria-hidden={hidden}
    >
      {children}
    </div>
  )
}

function emptyPresetFields(): LiveHerPresetFields {
  return {
    characterPrefix: '',
    seedreamExtraPrefix: '',
    adultPoseExtra: '',
    faceSwapExtraPrefix: '',
    // 기본은 `undefined` (= 워크플로우 기본 LoRA 사용). 프리셋에서 LoRA 를
    // 명시적으로 저장한 경우에만 배열이 채워진다.
    faceSwapLoras: undefined,
    faceSwapSeedreamPrompt: FACE_SWAP_SEEDREAM_PROMPT_DEFAULT,
    faceSwapSeedreamPromptPrefix: '',
    faceSwapSeedreamPromptSuffix: '',
    outputFolder: '',
    autoSaveToFolder: true,
  }
}

/** Round-trip time from fetch start until JSON parsed (includes server + upstream polling). */
function formatElapsedMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}초`
  const m = Math.floor(ms / 60_000)
  const s = ((ms % 60_000) / 1000).toFixed(0)
  return `${m}분 ${s}초`
}

/** Avoid stale browser cache when the same URL string is reused across runs. */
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

function fileKey(f: File): string {
  return `${f.name}\0${f.size}\0${f.lastModified}`
}

export default function App() {
  const [tab, setTab] = useState<LiveHerTab>('zitBase')
  const [presetFields, setPresetFields] = useState<LiveHerPresetFields>(emptyPresetFields)
  const workspace = useWorkspace()

  const patchPreset = useCallback((p: Partial<LiveHerPresetFields>) => {
    setPresetFields((prev) => ({ ...prev, ...p }))
  }, [])

  const onPresetLoad = useCallback((preset: CharacterPreset) => {
    setPresetFields({
      characterPrefix: preset.characterPrefix ?? '',
      seedreamExtraPrefix: preset.seedreamExtraPrefix ?? '',
      adultPoseExtra: preset.adultPoseExtra ?? '',
      faceSwapExtraPrefix: preset.faceSwapExtraPrefix ?? '',
      faceSwapLoras: preset.faceSwapLoras,
      faceSwapSeedreamPrompt:
        preset.faceSwapSeedreamPrompt ?? FACE_SWAP_SEEDREAM_PROMPT_DEFAULT,
      faceSwapSeedreamPromptPrefix: preset.faceSwapSeedreamPromptPrefix ?? '',
      faceSwapSeedreamPromptSuffix: preset.faceSwapSeedreamPromptSuffix ?? '',
      outputFolder: preset.outputFolder ?? '',
      autoSaveToFolder: preset.autoSaveToFolder ?? true,
    })
  }, [])

  const saveFallback = useMemo(
    () =>
      presetFields.outputFolder?.trim() || workspace.rootInfo?.path || '',
    [presetFields.outputFolder, workspace.rootInfo?.path],
  )

  const sf = useCallback(
    (
      panel:
        | 'zitBase'
        | 'dataset'
        | 'adultRef'
        | 'faceSwap'
        | 'qwenEdit'
        | 'video'
        | 'adultVideoBatch'
        | 'generalVideoAuto',
    ) => saveFolderForPanel(workspace.paths, panel, saveFallback),
    [workspace.paths, saveFallback],
  )

  const [panelMounted, setPanelMounted] = useState<
    Partial<Record<LiveHerTab, boolean>>
  >(() => ({ zitBase: true }))

  useEffect(() => {
    setPanelMounted((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }))
  }, [tab])

  return (
    <div className="app">
      <header className="header">
        <h1>LiveHer · 파이프라인 · ZIT · SeeDream · GPT Image · Comfy · MuleRouter</h1>
        <p className="sub">
          기반 이미지 / 데이터셋(SeeDream) / SeeDream 4.5 / GPT Image 2(OpenAI) / Wan 2.6 I2I(MuleRouter) / 성인
          레퍼런스(ZIT) / 페이스 스왑(SeeDream·마스크). 레거시 탭: Qwen 편집 · Wan I2V · Grok.
        </p>
        <WorkspaceSelector
          autoSave={presetFields.autoSaveToFolder ?? true}
          onAutoSaveChange={(v) => patchPreset({ autoSaveToFolder: v })}
        />
        <WorkspaceFolderPanel />
        <ComfyInstancesPanel />
        <PresetPicker
          onLoad={onPresetLoad}
          getCurrentSettings={() => presetFields}
          preferredPresetName={workspace.preferredPresetName}
          autoLoadOnPreferredChange
        />
        <nav className="tabs" aria-label="모드">
          <button
            type="button"
            className={tab === 'zitBase' ? 'active' : ''}
            onClick={() => setTab('zitBase')}
          >
            ZIT 기반
          </button>
          <button
            type="button"
            className={tab === 'seedream' ? 'active' : ''}
            onClick={() => setTab('seedream')}
          >
            SeeDream 데이터셋
          </button>
          <button
            type="button"
            className={tab === 'seedream45' ? 'active' : ''}
            onClick={() => setTab('seedream45')}
          >
            SeeDream 4.5
          </button>
          <button
            type="button"
            className={tab === 'gptImage2' ? 'active' : ''}
            onClick={() => setTab('gptImage2')}
          >
            GPT Image
          </button>
          <button
            type="button"
            className={tab === 'wan26Image' ? 'active' : ''}
            onClick={() => setTab('wan26Image')}
          >
            Wan 2.6 I2I
          </button>
          <button
            type="button"
            className={tab === 'adultRef' ? 'active' : ''}
            onClick={() => setTab('adultRef')}
          >
            성인 레퍼런스
          </button>
          <button
            type="button"
            className={tab === 'faceSwap' ? 'active' : ''}
            onClick={() => setTab('faceSwap')}
          >
            Face Swap
          </button>
          <button
            type="button"
            className={tab === 'generalVideoAuto' ? 'active' : ''}
            onClick={() => setTab('generalVideoAuto')}
          >
            일반 영상 자동화
          </button>
          <button
            type="button"
            className={tab === 'adultVideoBatch' ? 'active' : ''}
            onClick={() => setTab('adultVideoBatch')}
          >
            성인용 영상 자동화
          </button>
          <button
            type="button"
            className={tab === 'adultVideoSingle' ? 'active' : ''}
            onClick={() => setTab('adultVideoSingle')}
          >
            단일 성인 영상
          </button>
          <button
            type="button"
            className={tab === 'edit' ? 'active' : ''}
            onClick={() => setTab('edit')}
          >
            편집 (레거시)
          </button>
          <button
            type="button"
            className={tab === 'video' ? 'active' : ''}
            onClick={() => setTab('video')}
          >
            I2V 비디오 (레거시)
          </button>
          <button
            type="button"
            className={tab === 'grok' ? 'active' : ''}
            onClick={() => setTab('grok')}
          >
            Grok
          </button>
        </nav>
        <LiveHerActivityStrip activeTab={tab} onSelectTab={setTab} />
      </header>

      <main className="main">
        <TabPanel id="zitBase" activeTab={tab} mounted={!!panelMounted.zitBase}>
          <LiveHerZitBasePanel
            presetFields={presetFields}
            patchPreset={patchPreset}
            saveFolderBase={sf('zitBase')}
          />
        </TabPanel>
        <TabPanel id="seedream" activeTab={tab} mounted={!!panelMounted.seedream}>
          <LiveHerSeedreamPanel
            presetFields={presetFields}
            patchPreset={patchPreset}
            saveFolderBase={sf('dataset')}
          />
        </TabPanel>
        <TabPanel id="seedream45" activeTab={tab} mounted={!!panelMounted.seedream45}>
          <LiveHerSeedream45Panel saveFolderBase={sf('zitBase')} />
        </TabPanel>
        <TabPanel id="gptImage2" activeTab={tab} mounted={!!panelMounted.gptImage2}>
          <LiveHerGptImage2Panel />
        </TabPanel>
        <TabPanel id="wan26Image" activeTab={tab} mounted={!!panelMounted.wan26Image}>
          <Wan26ImagePanel />
        </TabPanel>
        <TabPanel id="adultRef" activeTab={tab} mounted={!!panelMounted.adultRef}>
          <LiveHerAdultRefPanel
            presetFields={presetFields}
            patchPreset={patchPreset}
          />
        </TabPanel>
        <TabPanel id="faceSwap" activeTab={tab} mounted={!!panelMounted.faceSwap}>
          <LiveHerFaceSwapPanel
            presetFields={presetFields}
            patchPreset={patchPreset}
          />
        </TabPanel>
        <TabPanel
          id="generalVideoAuto"
          activeTab={tab}
          mounted={!!panelMounted.generalVideoAuto}
        >
          <GeneralVideoAutomationPanel presetFields={presetFields} />
        </TabPanel>
        <TabPanel
          id="adultVideoBatch"
          activeTab={tab}
          mounted={!!panelMounted.adultVideoBatch}
        >
          <AdultVideoBatchPanel presetFields={presetFields} />
        </TabPanel>
        <TabPanel
          id="adultVideoSingle"
          activeTab={tab}
          mounted={!!panelMounted.adultVideoSingle}
        >
          <AdultVideoSinglePanel presetFields={presetFields} />
        </TabPanel>
        <TabPanel id="edit" activeTab={tab} mounted={!!panelMounted.edit}>
          <EditPanel />
        </TabPanel>
        <TabPanel id="video" activeTab={tab} mounted={!!panelMounted.video}>
          <VideoPanel />
        </TabPanel>
        <TabPanel id="grok" activeTab={tab} mounted={!!panelMounted.grok}>
          <GrokChatPanel />
        </TabPanel>
      </main>
    </div>
  )
}

function EditPanel() {
  const { character, spot } = useWorkspace()
  const [files, setFiles] = useState<File[]>([])
  const [imageUrlsText, setImageUrlsText] = useState('')
  const [instruction, setInstruction] = useState('')
  const [negativePrompt, setNegativePrompt] = useState('')
  const [size, setSize] = useState('')
  const [n, setN] = useState<'1' | '2' | '3' | '4' | '5' | '6'>('1')
  const [seed, setSeed] = useState('')
  const [disableSafety, setDisableSafety] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [outUrls, setOutUrls] = useState<string[]>([])
  const [requestId, setRequestId] = useState<string | null>(null)
  const [seedLabel, setSeedLabel] = useState<string | null>(null)
  const [elapsedLabel, setElapsedLabel] = useState<string | null>(null)

  const { setActivity } = useLiveHerActivity()
  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (loading) {
      setActivity('edit', { title: 'Qwen Image 편집', phase: 'running', ...ws })
      return
    }
    if (outUrls.length > 0) {
      setActivity('edit', {
        title: 'Qwen Image 편집',
        phase: 'done',
        done: outUrls.length,
        total: outUrls.length,
        ...ws,
      })
    } else {
      setActivity('edit', null)
    }
  }, [loading, outUrls.length, character, spot, setActivity])

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setOutUrls([])
    setRequestId(null)
    setSeedLabel(null)
    setElapsedLabel(null)
    setLoading(true)
    let t0 = 0
    try {
      const urlLines = imageUrlsText
        .split(/[\n\r,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      const total = files.length + urlLines.length
      if (total < 1) {
        throw new Error('레퍼런스 이미지를 1장 이상 넣으세요 (파일 또는 URL).')
      }
      if (total > 3) {
        throw new Error('레퍼런스는 파일과 URL 합쳐 최대 3장입니다.')
      }

      const fd = new FormData()
      fd.append('instruction', instruction)
      if (negativePrompt.trim() !== '') {
        fd.append('negative_prompt', negativePrompt.trim())
      }
      if (size.trim() !== '') fd.append('size', size.trim())
      fd.append('n', n)
      if (seed.trim() !== '') fd.append('seed', seed.trim())
      if (disableSafety) fd.append('disableSafety', 'true')
      if (imageUrlsText.trim() !== '') {
        fd.append('imageUrls', imageUrlsText)
      }
      for (const f of files) {
        fd.append('images', f)
      }

      t0 = performance.now()
      const res = await fetch('/api/edit', {
        method: 'POST',
        body: fd,
        cache: 'no-store',
      })
      const data = (await res.json()) as {
        error?: string
        imageUrl?: string
        imageUrls?: string[]
        requestId?: string
        seed?: number
      }
      if (!res.ok) {
        throw new Error(data.error ?? res.statusText)
      }
      const urls = data.imageUrls?.length
        ? data.imageUrls
        : data.imageUrl
          ? [data.imageUrl]
          : []
      if (urls.length > 0) {
        setOutUrls(urls)
        setRequestId(data.requestId ?? null)
        setSeedLabel(
          typeof data.seed === 'number' ? String(data.seed) : null,
        )
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '요청 실패')
    } finally {
      setLoading(false)
      if (t0 > 0) {
        setElapsedLabel(formatElapsedMs(performance.now() - t0))
      }
    }
  }

  return (
    <section className="panel">
      <form className="form" onSubmit={onSubmit}>
        <p className="sub hint" style={{ margin: 0 }}>
          (레거시) Alibaba <strong>Qwen Image Edit Max</strong>. 자동 저장 없음 — 결과 URL을 직접 다운로드하세요.
        </p>

        <label className="field">
          <span>
            레퍼런스 이미지 파일 (최대 3장, URL과 합산). 한 번에 여러 장(Ctrl/⌘+클릭) 또는
            반복 추가.
          </span>
          <input
            type="file"
            accept="image/*"
            multiple
            onChange={(e) => {
              const list = e.target.files
              if (!list?.length) {
                e.target.value = ''
                return
              }
              const picked = Array.from(list)
              setFiles((prev) => {
                const keys = new Set(prev.map(fileKey))
                const merged: File[] = [...prev]
                for (const f of picked) {
                  const k = fileKey(f)
                  if (keys.has(k)) continue
                  keys.add(k)
                  merged.push(f)
                  if (merged.length >= 3) break
                }
                return merged.slice(0, 3)
              })
              e.target.value = ''
            }}
          />
        </label>
        {files.length > 0 && (
          <div className="field wan26-file-list">
            <span>선택된 파일 ({files.length}/3)</span>
            <ul className="wan26-file-list__items">
              {files.map((f, i) => (
                <li key={fileKey(f)}>
                  <span className="wan26-file-list__name" title={f.name}>
                    {f.name}
                  </span>
                  <button
                    type="button"
                    className="wan26-file-list__remove"
                    onClick={() =>
                      setFiles((prev) => prev.filter((_, j) => j !== i))
                    }
                  >
                    제거
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="wan26-file-list__clear"
              onClick={() => setFiles([])}
            >
              파일 선택 초기화
            </button>
          </div>
        )}

        <label className="field">
          <span>이미지 URL (줄바꿈 또는 쉼표로 구분, 파일과 합쳐 최대 3장)</span>
          <textarea
            value={imageUrlsText}
            onChange={(e) => setImageUrlsText(e.target.value)}
            rows={3}
            placeholder={'https://example.com/a.jpg\nhttps://example.com/b.png'}
          />
        </label>

        <label className="field">
          <span>편집 지시문 (프롬프트)</span>
          <textarea
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            rows={4}
            required
            placeholder='예: Image 1의 인물과 Image 2의 배경을 합성해 자연스럽게'
          />
        </label>

        <label className="field">
          <span>네거티브 프롬프트 (선택)</span>
          <textarea
            value={negativePrompt}
            onChange={(e) => setNegativePrompt(e.target.value)}
            rows={2}
            placeholder="예: blurry, low quality, deformed"
          />
        </label>

        <label className="field">
          <span>출력 크기 (선택, 예: 1024*1024). 비우면 입력 비율에 맞춤.</span>
          <input
            type="text"
            value={size}
            onChange={(e) => setSize(e.target.value)}
            placeholder="비우면 기본"
          />
        </label>

        <label className="field">
          <span>생성 개수 n (1–6, 비용에 영향)</span>
          <select
            value={n}
            onChange={(e) =>
              setN(e.target.value as '1' | '2' | '3' | '4' | '5' | '6')
            }
          >
            <option value="1">1</option>
            <option value="2">2</option>
            <option value="3">3</option>
            <option value="4">4</option>
            <option value="5">5</option>
            <option value="6">6</option>
          </select>
        </label>

        <label className="field">
          <span>시드 (선택, 비우면 서버에서 랜덤)</span>
          <input
            type="text"
            inputMode="numeric"
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
            placeholder="비우면 서버 랜덤"
          />
        </label>

        <label className="field field-checkbox">
          <input
            type="checkbox"
            checked={disableSafety}
            onChange={(e) => setDisableSafety(e.target.checked)}
          />
          <span>
            콘텐츠 안전 필터 끄기 (upstream <code>safety_filter: false</code>)
          </span>
        </label>

        <button type="submit" disabled={loading}>
          {loading ? '편집 중…' : 'Qwen Image Edit Max'}
        </button>
      </form>
      {error && <p className="err">{error}</p>}
      {requestId && (
        <p className="meta">
          task id: <code>{requestId}</code>
        </p>
      )}
      {seedLabel !== null && (
        <p className="meta">
          적용된 seed: <code>{seedLabel}</code>
        </p>
      )}
      {elapsedLabel !== null && (
        <p className="meta">
          소요 시간 (클라이언트 측): <strong>{elapsedLabel}</strong>
        </p>
      )}
      {outUrls.length > 0 && requestId && (
        <div className="result-grid">
          {outUrls.map((url, i) => (
            <figure className="result" key={`${requestId}-${i}`}>
              <img
                src={mediaSrcWithBust(url, `${requestId}-${i}`)}
                alt={`편집 결과 ${i + 1}`}
              />
              <figcaption>
                <a href={url} target="_blank" rel="noreferrer">
                  원본 URL 열기 ({i + 1})
                </a>
                <span className="hint"> (URL은 약 24시간 유효)</span>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </section>
  )
}

function VideoPanel() {
  const { character, spot } = useWorkspace()
  const [file, setFile] = useState<File | null>(null)
  const [lastFile, setLastFile] = useState<File | null>(null)
  const [imageUrl, setImageUrl] = useState('')
  const [lastImageUrl, setLastImageUrl] = useState('')
  const [useUrl, setUseUrl] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [duration, setDuration] = useState<'5' | '8'>('5')
  const [resolution, setResolution] = useState<'480p' | '720p'>('480p')
  const [seed, setSeed] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [requestId, setRequestId] = useState<string | null>(null)
  const [usedSeed, setUsedSeed] = useState<string | null>(null)
  const [elapsedLabel, setElapsedLabel] = useState<string | null>(null)

  const { setActivity } = useLiveHerActivity()
  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (loading) {
      setActivity('video', { title: 'Wan I2V', phase: 'running', ...ws })
      return
    }
    if (videoUrl) {
      setActivity('video', {
        title: 'Wan I2V',
        phase: 'done',
        done: 1,
        total: 1,
        ...ws,
      })
    } else {
      setActivity('video', null)
    }
  }, [loading, videoUrl, character, spot, setActivity])

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setVideoUrl(null)
    setRequestId(null)
    setUsedSeed(null)
    setElapsedLabel(null)
    setLoading(true)
    let t0 = 0
    try {
      const fd = new FormData()
      fd.append('prompt', prompt)
      fd.append('duration', duration)
      fd.append('resolution', resolution)
      if (seed.trim() !== '') fd.append('seed', seed.trim())
      if (useUrl) {
        if (!imageUrl.trim()) {
          throw new Error('첫 프레임 이미지 URL을 입력하세요.')
        }
        fd.append('imageUrl', imageUrl.trim())
        if (lastImageUrl.trim() !== '') {
          fd.append('lastFrameUrl', lastImageUrl.trim())
        }
      } else {
        if (!file) {
          throw new Error('첫 프레임 이미지 파일을 선택하세요.')
        }
        fd.append('image', file)
        if (lastFile) {
          fd.append('last_frame', lastFile)
        }
      }

      t0 = performance.now()
      const res = await fetch('/api/video', {
        method: 'POST',
        body: fd,
        cache: 'no-store',
      })
      const data = (await res.json()) as {
        error?: string
        videoUrl?: string
        requestId?: string
        seed?: number
      }
      if (!res.ok) {
        throw new Error(data.error ?? res.statusText)
      }
      if (data.videoUrl) {
        setVideoUrl(data.videoUrl)
        setRequestId(data.requestId ?? null)
        setUsedSeed(
          typeof data.seed === 'number' ? String(data.seed) : null,
        )
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '요청 실패')
    } finally {
      setLoading(false)
      if (t0 > 0) {
        setElapsedLabel(formatElapsedMs(performance.now() - t0))
      }
    }
  }

  return (
    <section className="panel">
      <form className="form" onSubmit={onSubmit}>
        <p className="sub hint" style={{ margin: 0 }}>
          (레거시) Wan 2.2 Spicy I2V 1회 호출 테스터. 자동 저장 없음 — 일괄 자동화는 「성인용 영상 자동화」 탭을 사용하세요.
        </p>
        <fieldset className="mode-toggle">
          <legend>첫 프레임 이미지</legend>
          <label>
            <input
              type="radio"
              name="vsrc"
              checked={!useUrl}
              onChange={() => setUseUrl(false)}
            />
            파일
          </label>
          <label>
            <input
              type="radio"
              name="vsrc"
              checked={useUrl}
              onChange={() => setUseUrl(true)}
            />
            URL
          </label>
        </fieldset>

        {!useUrl ? (
          <label className="field">
            <span>첫 프레임 (필수)</span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </label>
        ) : (
          <label className="field">
            <span>첫 프레임 URL (필수)</span>
            <input
              type="url"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://..."
            />
          </label>
        )}

        {!useUrl ? (
          <label className="field">
            <span>마지막 프레임 (선택, 지원 시 upstream에 last_frame으로 전달)</span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => setLastFile(e.target.files?.[0] ?? null)}
            />
          </label>
        ) : (
          <label className="field">
            <span>마지막 프레임 URL (선택)</span>
            <input
              type="url"
              value={lastImageUrl}
              onChange={(e) => setLastImageUrl(e.target.value)}
              placeholder="https://..."
            />
          </label>
        )}

        <label className="field">
          <span>모션 프롬프트</span>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={4}
            required
            placeholder="예: 부드러운 카메라 무브먼트, 배경이 살짝 움직임"
          />
        </label>

        <label className="field">
          <span>길이 (초)</span>
          <select
            value={duration}
            onChange={(e) => setDuration(e.target.value as '5' | '8')}
          >
            <option value="5">5초</option>
            <option value="8">8초</option>
          </select>
        </label>

        <label className="field">
          <span>해상도</span>
          <select
            value={resolution}
            onChange={(e) =>
              setResolution(e.target.value as '480p' | '720p')
            }
          >
            <option value="480p">480p</option>
            <option value="720p">720p</option>
          </select>
        </label>

        <label className="field">
          <span>시드 (선택, 비우면 서버에서 랜덤)</span>
          <input
            type="text"
            inputMode="numeric"
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
            placeholder="비우면 서버 랜덤"
          />
        </label>

        <button type="submit" disabled={loading}>
          {loading ? '생성 중… (시간이 걸릴 수 있음)' : 'Wan-2.2 Spicy I2V'}
        </button>
      </form>
      {error && <p className="err">{error}</p>}
      {requestId && (
        <p className="meta">
          task id: <code>{requestId}</code>
        </p>
      )}
      {usedSeed !== null && (
        <p className="meta">
          적용된 seed: <code>{usedSeed}</code>
        </p>
      )}
      {elapsedLabel !== null && (
        <p className="meta">
          소요 시간 (클라이언트 측): <strong>{elapsedLabel}</strong>
        </p>
      )}
      {videoUrl && requestId && (
        <figure className="result">
          <video
            key={requestId}
            src={mediaSrcWithBust(videoUrl, requestId)}
            controls
            playsInline
          />
          <figcaption>
            <a href={videoUrl} target="_blank" rel="noreferrer">
              원본 URL 열기
            </a>
          </figcaption>
        </figure>
      )}
    </section>
  )
}

type GrokTurn = { role: 'user' | 'assistant'; content: string }

const GROK_REFINE_SYSTEM =
  '이미지 생성·편집용 프롬프트를 사용자 요청에 맞게 다듬어 줘. 불필요한 장황한 설명은 줄이고, 결과 위주로 답해.'

function GrokChatPanel() {
  const [systemPreset, setSystemPreset] = useState<'none' | 'refine' | 'custom'>(
    'refine',
  )
  const [customSystem, setCustomSystem] = useState('')
  const [model, setModel] = useState('')
  const [turns, setTurns] = useState<GrokTurn[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastMeta, setLastMeta] = useState<{
    model: string
    finishReason: string | null
  } | null>(null)
  const [elapsedLabel, setElapsedLabel] = useState<string | null>(null)

  function systemContentForRequest(): string | null {
    if (systemPreset === 'none') return null
    if (systemPreset === 'refine') return GROK_REFINE_SYSTEM
    const t = customSystem.trim()
    return t !== '' ? t : null
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    const text = input.trim()
    if (!text || loading) return
    setError(null)
    setLastMeta(null)
    setElapsedLabel(null)
    setLoading(true)
    const t0 = performance.now()
    const sys = systemContentForRequest()
    const messages: Array<{
      role: 'system' | 'user' | 'assistant'
      content: string
    }> = []
    if (sys) messages.push({ role: 'system', content: sys })
    for (const t of turns) {
      messages.push({ role: t.role, content: t.content })
    }
    messages.push({ role: 'user', content: text })

    try {
      const res = await fetch('/api/grok-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages,
          ...(model.trim() !== '' ? { model: model.trim() } : {}),
        }),
        cache: 'no-store',
      })
      const data = (await res.json()) as {
        error?: string
        reply?: string
        model?: string
        finishReason?: string | null
      }
      if (!res.ok) {
        throw new Error(data.error ?? res.statusText)
      }
      const reply = data.reply
      if (typeof reply !== 'string') {
        throw new Error('Invalid response')
      }
      setTurns((prev) => [
        ...prev,
        { role: 'user', content: text },
        { role: 'assistant', content: reply },
      ])
      setInput('')
      setLastMeta({
        model: data.model ?? '',
        finishReason:
          typeof data.finishReason === 'string' || data.finishReason === null
            ? data.finishReason
            : null,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : '요청 실패')
    } finally {
      setLoading(false)
      setElapsedLabel(formatElapsedMs(performance.now() - t0))
    }
  }

  return (
    <section className="panel grok-chat">
      <form className="form" onSubmit={onSubmit}>
        <label className="field">
          <span>시스템 프리셋</span>
          <select
            value={systemPreset}
            onChange={(e) =>
              setSystemPreset(e.target.value as 'none' | 'refine' | 'custom')
            }
          >
            <option value="none">없음</option>
            <option value="refine">프롬프트 다듬기 (이미지용)</option>
            <option value="custom">직접 입력</option>
          </select>
        </label>
        {systemPreset === 'custom' && (
          <label className="field">
            <span>커스텀 시스템 메시지</span>
            <textarea
              value={customSystem}
              onChange={(e) => setCustomSystem(e.target.value)}
              rows={3}
              placeholder="모델 역할·톤 등"
            />
          </label>
        )}
        <label className="field">
          <span>모델 (선택, 비우면 서버 기본값)</span>
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="예: grok-4-0709"
          />
        </label>

        <div className="grok-chat__log" aria-live="polite">
          {turns.length === 0 ? (
            <p className="meta" style={{ margin: 0 }}>
              메시지를 보내면 대화가 여기에 쌓입니다.
            </p>
          ) : (
            turns.map((t, i) => (
              <div
                key={`${i}-${t.role}-${t.content.slice(0, 24)}`}
                className={
                  t.role === 'user'
                    ? 'grok-chat__bubble grok-chat__bubble--user'
                    : 'grok-chat__bubble grok-chat__bubble--assistant'
                }
              >
                <span className="grok-chat__role">
                  {t.role === 'user' ? '나' : 'Grok'}
                </span>
                <pre className="grok-chat__text">{t.content}</pre>
              </div>
            ))
          )}
        </div>

        <label className="field">
          <span>메시지</span>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            rows={3}
            placeholder="질문이나 프롬프트 초안…"
            disabled={loading}
          />
        </label>

        <div className="grok-chat__actions">
          <button type="submit" disabled={loading || !input.trim()}>
            {loading ? '전송 중…' : '보내기'}
          </button>
          <button
            type="button"
            className="grok-chat__clear"
            disabled={loading || turns.length === 0}
            onClick={() => {
              setTurns([])
              setLastMeta(null)
              setError(null)
            }}
          >
            대화 비우기
          </button>
        </div>
      </form>
      {error && <p className="err">{error}</p>}
      {lastMeta && lastMeta.model && (
        <p className="meta">
          모델: <code>{lastMeta.model}</code>
          {lastMeta.finishReason != null && lastMeta.finishReason !== '' && (
            <>
              {' '}
              · finish: <code>{lastMeta.finishReason}</code>
            </>
          )}
        </p>
      )}
      {elapsedLabel !== null && (
        <p className="meta">
          소요 시간 (클라이언트 측): <strong>{elapsedLabel}</strong>
        </p>
      )}
    </section>
  )
}
