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
import SeedanceFastPanel from './liveher/SeedanceFastPanel'
import Wan30PrimePanel from './liveher/Wan30PrimePanel'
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
            className={tab === 'seedanceFast' ? 'active' : ''}
            onClick={() => setTab('seedanceFast')}
          >
            Seedance 2.0 Fast
          </button>
          <button
            type="button"
            className={tab === 'wan30Prime' ? 'active' : ''}
            onClick={() => setTab('wan30Prime')}
          >
            Wan 3.0 Prime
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
        <TabPanel
          id="seedanceFast"
          activeTab={tab}
          mounted={!!panelMounted.seedanceFast}
        >
          <SeedanceFastPanel />
        </TabPanel>
        <TabPanel
          id="wan30Prime"
          activeTab={tab}
          mounted={!!panelMounted.wan30Prime}
        >
          <Wan30PrimePanel />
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
  const [imageUrl, setImageUrl] = useState('')
  const [useUrl, setUseUrl] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [negativePrompt, setNegativePrompt] = useState('')
  const [duration, setDuration] = useState(5)
  const [resolution, setResolution] = useState<'720p' | '1080p'>('720p')
  const [seed, setSeed] = useState('')
  const [useLastFrame, setUseLastFrame] = useState(true)
  const [lastFrameSource, setLastFrameSource] = useState<'same' | 'custom'>(
    'same',
  )
  const [lastUseUrl, setLastUseUrl] = useState(false)
  const [lastFile, setLastFile] = useState<File | null>(null)
  const [lastImageUrl, setLastImageUrl] = useState('')
  const [seedanceRatio, setSeedanceRatio] = useState<'9:16' | '4:3'>('9:16')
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
      setActivity('video', { title: 'Wan 2.7 I2V', phase: 'running', ...ws })
      return
    }
    if (videoUrl) {
      setActivity('video', {
        title: 'Wan 2.7 I2V',
        phase: 'done',
        done: 1,
        total: 1,
        ...ws,
      })
    } else {
      setActivity('video', null)
    }
  }, [loading, videoUrl, character, spot, setActivity])

  async function handleGenerate(
    model: 'wan22' | 'wan27' | 'wan30' | 'seedance',
  ) {
    setError(null)
    setVideoUrl(null)
    setRequestId(null)
    setUsedSeed(null)
    setElapsedLabel(null)
    if (prompt.trim() === '') {
      setError('모션 프롬프트를 입력하세요.')
      return
    }
    setLoading(true)
    let t0 = 0
    try {
      const fd = new FormData()
      fd.append('model', model)
      fd.append('prompt', prompt)
      if (negativePrompt.trim() !== '')
        fd.append('negative_prompt', negativePrompt.trim())
      fd.append('duration', String(duration))
      fd.append('resolution', resolution)
      if (seed.trim() !== '') fd.append('seed', seed.trim())
      if (model === 'seedance') {
        fd.append('seedanceRatio', seedanceRatio)
      }
      if (model === 'wan22' || model === 'seedance') {
        fd.append('useLastFrame', useLastFrame ? 'true' : 'false')
        if (useLastFrame) {
          fd.append('lastFrameSource', lastFrameSource)
          if (lastFrameSource === 'custom') {
            if (lastUseUrl) {
              if (!lastImageUrl.trim()) {
                throw new Error('last frame 이미지 URL을 입력하세요.')
              }
              fd.append('lastImageUrl', lastImageUrl.trim())
            } else {
              if (!lastFile) {
                throw new Error('last frame 이미지 파일을 선택하세요.')
              }
              fd.append('lastImage', lastFile)
            }
          }
        }
      }
      if (useUrl) {
        if (!imageUrl.trim()) {
          throw new Error('첫 프레임 이미지 URL을 입력하세요.')
        }
        fd.append('imageUrl', imageUrl.trim())
      } else {
        if (!file) {
          throw new Error('첫 프레임 이미지 파일을 선택하세요.')
        }
        fd.append('image', file)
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
      <form className="form" onSubmit={(e) => e.preventDefault()}>
        <p className="sub hint" style={{ margin: 0 }}>
          (레거시) Wan 2.2 / 2.7 Spicy / Seedance 2.0 Fast I2V 1회 호출 테스터. 자동 저장 없음 — 일괄 자동화는 「성인용 영상 자동화」 탭을 사용하세요.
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
          <span>네거티브 프롬프트 (선택)</span>
          <textarea
            value={negativePrompt}
            onChange={(e) => setNegativePrompt(e.target.value)}
            rows={3}
            placeholder="예: blurry, distorted face, extra limbs"
          />
        </label>

        <label className="field">
          <span>길이 (초, 2~15)</span>
          <input
            type="number"
            min={2}
            max={15}
            value={duration}
            onChange={(e) =>
              setDuration(Math.max(2, Math.min(15, Number(e.target.value) || 2)))
            }
          />
        </label>

        <label className="field">
          <span>해상도</span>
          <select
            value={resolution}
            onChange={(e) =>
              setResolution(e.target.value as '720p' | '1080p')
            }
          >
            <option value="720p">720p</option>
            <option value="1080p">1080p</option>
          </select>
        </label>

        <label className="field">
          <span>Seedance 비율</span>
          <select
            value={seedanceRatio}
            disabled={loading}
            onChange={(e) =>
              setSeedanceRatio(e.target.value === '4:3' ? '4:3' : '9:16')
            }
          >
            <option value="9:16">9:16 (720×1280)</option>
            <option value="4:3">4:3 (1112×834)</option>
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

        <p className="sub hint" style={{ margin: 0 }}>
          2.2는 480p/720p·5/8초, 2.7은 720p/1080p·2~15초 — 선택한 모델에 맞게 자동 보정됩니다.
          3.0 Prime은 MuleRouter(w3.0-video-pro) 호출이며 720p 선택 시 1080p로 처리, 네거티브 프롬프트는 무시됩니다.
          Seedance 2.0 Fast는 720p, 무음, 워터마크 없음, 길이 4–15초이며 비율은 9:16 또는 4:3을 고를 수 있습니다.
        </p>

        <label
          className="field"
          style={{ display: 'flex', alignItems: 'center', gap: 8 }}
        >
          <input
            type="checkbox"
            checked={useLastFrame}
            disabled={loading}
            onChange={(e) => setUseLastFrame(e.target.checked)}
          />
          <span>Wan 2.2 / Seedance: last frame 사용 (끄면 first frame만)</span>
        </label>

        {useLastFrame && (
          <fieldset className="mode-toggle">
            <legend>Wan 2.2 / Seedance last frame</legend>
            <label>
              <input
                type="radio"
                name="vlastsrc"
                checked={lastFrameSource === 'same'}
                disabled={loading}
                onChange={() => setLastFrameSource('same')}
              />
              첫 프레임과 같은 이미지
            </label>
            <label>
              <input
                type="radio"
                name="vlastsrc"
                checked={lastFrameSource === 'custom'}
                disabled={loading}
                onChange={() => setLastFrameSource('custom')}
              />
              다른 이미지
            </label>
          </fieldset>
        )}

        {useLastFrame && lastFrameSource === 'custom' && (
          <>
            <fieldset className="mode-toggle">
              <legend>last frame 이미지</legend>
              <label>
                <input
                  type="radio"
                  name="vlastkind"
                  checked={!lastUseUrl}
                  disabled={loading}
                  onChange={() => setLastUseUrl(false)}
                />
                파일
              </label>
              <label>
                <input
                  type="radio"
                  name="vlastkind"
                  checked={lastUseUrl}
                  disabled={loading}
                  onChange={() => setLastUseUrl(true)}
                />
                URL
              </label>
            </fieldset>
            {!lastUseUrl ? (
              <label className="field">
                <span>last frame (필수)</span>
                <input
                  type="file"
                  accept="image/*"
                  disabled={loading}
                  onChange={(e) => setLastFile(e.target.files?.[0] ?? null)}
                />
              </label>
            ) : (
              <label className="field">
                <span>last frame URL (필수)</span>
                <input
                  type="url"
                  value={lastImageUrl}
                  disabled={loading}
                  onChange={(e) => setLastImageUrl(e.target.value)}
                  placeholder="https://..."
                />
              </label>
            )}
          </>
        )}

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleGenerate('wan22')}
          >
            {loading ? '생성 중…' : 'Wan-2.2 Spicy I2V'}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleGenerate('wan27')}
          >
            {loading ? '생성 중…' : 'Wan-2.7 Spicy I2V'}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleGenerate('wan30')}
          >
            {loading ? '생성 중…' : 'Wan-3.0 Prime I2V'}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleGenerate('seedance')}
          >
            {loading ? '생성 중…' : 'Seedance 2.0 Fast I2V'}
          </button>
        </div>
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

type GrokAttachedFile = {
  fileId: string
  filename: string
}

type GrokTurn = {
  role: 'user' | 'assistant'
  content: string
  images?: string[]
  files?: GrokAttachedFile[]
}

type GrokRequestPart =
  | { type: 'input_text'; text: string }
  | { type: 'input_image'; image_url: string; detail: 'high' }
  | { type: 'input_file'; file_id: string; filename?: string }

type GrokRequestMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string | GrokRequestPart[]
}

type GrokAgentInfo = {
  id: string
  label: string
}

const GROK_MAX_ATTACH = 8
const GROK_MAX_IMAGE_BYTES = 20 * 1024 * 1024
const GROK_MAX_FILE_BYTES = 64 * 1024 * 1024
const GROK_DOC_EXT_RE =
  /\.(json|txt|md|csv|pdf|py|js|jsx|mjs|cjs|ts|tsx|java|html|htm|css|xml|ya?ml|toml|rs|go|c|cc|cpp|h|hpp|sh|sql|log|ini|rtf)$/i
const GROK_FILE_ACCEPT =
  'image/jpeg,image/png,.jpg,.jpeg,.png,.json,.txt,.md,.csv,.pdf,.py,.js,.jsx,.ts,.tsx,.java,.html,.css,.xml,.yaml,.yml'

function isGrokImageFile(file: File): boolean {
  const t = file.type.toLowerCase()
  if (t === 'image/jpeg' || t === 'image/jpg' || t === 'image/png') return true
  return /\.(jpe?g|png)$/i.test(file.name)
}

function isGrokDocFile(file: File): boolean {
  const t = file.type.toLowerCase()
  if (
    t.startsWith('text/') ||
    t === 'application/json' ||
    t === 'application/pdf' ||
    t === 'application/javascript' ||
    t === 'application/xml' ||
    t === 'application/yaml' ||
    t === 'application/x-yaml'
  ) {
    return true
  }
  return GROK_DOC_EXT_RE.test(file.name)
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () =>
      reject(reader.error ?? new Error('이미지를 읽지 못했습니다'))
    reader.readAsDataURL(file)
  })
}

function grokUserContent(
  text: string,
  images: string[],
  files: GrokAttachedFile[] = [],
): string | GrokRequestPart[] {
  if (images.length === 0 && files.length === 0) return text
  const parts: GrokRequestPart[] = [
    ...images.map((image_url) => ({
      type: 'input_image' as const,
      image_url,
      detail: 'high' as const,
    })),
    ...files.map((f) => ({
      type: 'input_file' as const,
      file_id: f.fileId,
      filename: f.filename,
    })),
  ]
  if (text) parts.push({ type: 'input_text', text })
  return parts
}

function GrokChatPanel() {
  const [agents, setAgents] = useState<GrokAgentInfo[]>([])
  const [agentId, setAgentId] = useState('')
  const [model, setModel] = useState('')
  const [turns, setTurns] = useState<GrokTurn[]>([])
  const [input, setInput] = useState('')
  const [pendingImages, setPendingImages] = useState<string[]>([])
  const [pendingFiles, setPendingFiles] = useState<GrokAttachedFile[]>([])
  const [uploadingFiles, setUploadingFiles] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastMeta, setLastMeta] = useState<{
    model: string
    finishReason: string | null
  } | null>(null)
  const [elapsedLabel, setElapsedLabel] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/api/grok-agents', { cache: 'no-store' })
        const data = (await res.json()) as {
          error?: string
          agents?: GrokAgentInfo[]
        }
        if (!res.ok) {
          throw new Error(data.error ?? res.statusText)
        }
        if (!cancelled) setAgents(Array.isArray(data.agents) ? data.agents : [])
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '에이전트 목록을 불러오지 못했습니다')
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  async function addAttachFiles(files: FileList | File[]) {
    const list = Array.from(files)
    const images: File[] = []
    const docs: File[] = []
    for (const file of list) {
      if (isGrokImageFile(file)) {
        if (file.size > GROK_MAX_IMAGE_BYTES) {
          setError(`이미지 한 장은 20MB를 넘을 수 없습니다: ${file.name}`)
          return
        }
        images.push(file)
        continue
      }
      if (isGrokDocFile(file)) {
        if (file.size > GROK_MAX_FILE_BYTES) {
          setError(`파일 한 개는 64MB를 넘을 수 없습니다: ${file.name}`)
          return
        }
        docs.push(file)
        continue
      }
      setError(
        `지원하지 않는 파일입니다: ${file.name} (jpg/png 또는 json/txt/md/pdf/csv 등)`,
      )
      return
    }

    const used = pendingImages.length + pendingFiles.length
    if (used + images.length + docs.length > GROK_MAX_ATTACH) {
      setError(`첨부는 최대 ${GROK_MAX_ATTACH}개입니다.`)
      return
    }

    const nextImages: string[] = []
    for (const file of images) {
      nextImages.push(await fileToDataUrl(file))
    }

    let nextFiles: GrokAttachedFile[] = []
    if (docs.length > 0) {
      setUploadingFiles(true)
      try {
        const fd = new FormData()
        for (const d of docs) fd.append('files', d)
        const res = await fetch('/api/grok-files', {
          method: 'POST',
          body: fd,
          cache: 'no-store',
        })
        const data = (await res.json()) as {
          error?: string
          files?: Array<{ id?: string; filename?: string }>
        }
        if (!res.ok) {
          throw new Error(data.error ?? res.statusText)
        }
        nextFiles = (data.files ?? [])
          .filter((f): f is { id: string; filename?: string } => typeof f.id === 'string')
          .map((f, i) => ({
            fileId: f.id,
            filename: f.filename || docs[i]?.name || 'file',
          }))
        if (nextFiles.length === 0) {
          throw new Error('파일 업로드 결과가 비어 있습니다.')
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : '파일 업로드 실패')
        setUploadingFiles(false)
        return
      } finally {
        setUploadingFiles(false)
      }
    }

    setError(null)
    if (nextImages.length > 0) {
      setPendingImages((prev) => [...prev, ...nextImages].slice(0, GROK_MAX_ATTACH))
    }
    if (nextFiles.length > 0) {
      setPendingFiles((prev) => [...prev, ...nextFiles].slice(0, GROK_MAX_ATTACH))
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    const text = input.trim()
    if (
      (!text && pendingImages.length === 0 && pendingFiles.length === 0) ||
      loading ||
      uploadingFiles
    ) {
      return
    }
    setError(null)
    setLastMeta(null)
    setElapsedLabel(null)
    setLoading(true)
    const t0 = performance.now()
    const messages: GrokRequestMessage[] = []
    for (const t of turns) {
      messages.push({
        role: t.role,
        content: grokUserContent(t.content, t.images ?? [], t.files ?? []),
      })
    }
    messages.push({
      role: 'user',
      content: grokUserContent(text, pendingImages, pendingFiles),
    })

    try {
      const res = await fetch('/api/grok-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages,
          ...(model.trim() !== '' ? { model: model.trim() } : {}),
          ...(agentId.trim() !== '' ? { agent: agentId.trim() } : {}),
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
        {
          role: 'user',
          content: text,
          images: pendingImages.length > 0 ? pendingImages : undefined,
          files: pendingFiles.length > 0 ? pendingFiles : undefined,
        },
        { role: 'assistant', content: reply },
      ])
      setInput('')
      setPendingImages([])
      setPendingFiles([])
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
          <span>에이전트</span>
          <select
            value={agentId}
            onChange={(e) => setAgentId(e.target.value)}
          >
            <option value=""></option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>모델 (선택, 비우면 서버 기본값)</span>
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="예: grok-4.7"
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
                {t.images && t.images.length > 0 && (
                  <div className="grok-chat__thumbs">
                    {t.images.map((src, idx) => (
                      <img
                        key={`${i}-img-${idx}`}
                        src={src}
                        alt={`첨부 ${idx + 1}`}
                        className="grok-chat__thumb"
                      />
                    ))}
                  </div>
                )}
                {t.files && t.files.length > 0 && (
                  <div className="grok-chat__files">
                    {t.files.map((f) => (
                      <span key={`${i}-file-${f.fileId}`} className="grok-chat__file-chip">
                        {f.filename}
                      </span>
                    ))}
                  </div>
                )}
                {t.content ? (
                  <pre className="grok-chat__text">{t.content}</pre>
                ) : null}
              </div>
            ))
          )}
        </div>

        <label className="field">
          <span>
            첨부 (이미지 jpg/png · 파일 json/txt/md/pdf/csv 등, 최대 8개)
          </span>
          <input
            type="file"
            accept={GROK_FILE_ACCEPT}
            multiple
            disabled={loading || uploadingFiles}
            onChange={(e) => {
              const files = e.target.files
              if (files && files.length > 0) {
                void addAttachFiles(files)
              }
              e.target.value = ''
            }}
          />
        </label>
        {pendingImages.length > 0 && (
          <div className="grok-chat__thumbs">
            {pendingImages.map((src, idx) => (
              <div key={`pending-${idx}`} className="grok-chat__thumb-wrap">
                <img src={src} alt={`첨부 ${idx + 1}`} className="grok-chat__thumb" />
                <button
                  type="button"
                  className="grok-chat__thumb-remove"
                  disabled={loading}
                  onClick={() =>
                    setPendingImages((prev) => prev.filter((_, i) => i !== idx))
                  }
                >
                  제거
                </button>
              </div>
            ))}
          </div>
        )}
        {pendingFiles.length > 0 && (
          <div className="grok-chat__files">
            {pendingFiles.map((f, idx) => (
              <div key={`pending-file-${f.fileId}`} className="grok-chat__file-wrap">
                <span className="grok-chat__file-chip">{f.filename}</span>
                <button
                  type="button"
                  className="grok-chat__thumb-remove"
                  disabled={loading}
                  onClick={() =>
                    setPendingFiles((prev) => prev.filter((_, i) => i !== idx))
                  }
                >
                  제거
                </button>
              </div>
            ))}
          </div>
        )}
        {uploadingFiles && <p className="meta">파일 업로드 중…</p>}

        <label className="field">
          <span>메시지</span>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            rows={3}
            placeholder="질문이나 프롬프트 초안… 이미지나 파일만 보내도 됩니다."
            disabled={loading}
          />
        </label>

        <div className="grok-chat__actions">
          <button
            type="submit"
            disabled={
              loading ||
              uploadingFiles ||
              (!input.trim() &&
                pendingImages.length === 0 &&
                pendingFiles.length === 0)
            }
          >
            {loading ? '전송 중…' : uploadingFiles ? '업로드 중…' : '보내기'}
          </button>
          <button
            type="button"
            className="grok-chat__clear"
            disabled={
              loading ||
              uploadingFiles ||
              (turns.length === 0 &&
                pendingImages.length === 0 &&
                pendingFiles.length === 0)
            }
            onClick={() => {
              setTurns([])
              setPendingImages([])
              setPendingFiles([])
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
