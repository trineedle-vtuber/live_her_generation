import { useEffect, useMemo, useState } from 'react'
import { useLiveHerActivity, formatActivityWorkspaceLabel } from '../context/LiveHerActivityContext'
import { useWorkspace } from '../context/WorkspaceContext'

type GptImgSuccess = {
  success: true
  images?: Array<{ b64_json?: string; revised_prompt?: string }>
  output_format?: 'png' | 'jpeg' | 'webp'
}

function formatNowSlug(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

function mimeFromFormat(f?: string): string {
  if (f === 'jpeg') return 'image/jpeg'
  if (f === 'webp') return 'image/webp'
  return 'image/png'
}

function extFromFormat(f?: string): string {
  if (f === 'jpeg') return 'jpg'
  if (f === 'webp') return 'webp'
  return 'png'
}

function base64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

export default function LiveHerGptImage2Panel() {
  const { character, spot } = useWorkspace()
  const [prompt, setPrompt] = useState('')
  const [first, setFirst] = useState<File | null>(null)
  const [second, setSecond] = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const [healthLoading, setHealthLoading] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const [outputFormatHint, setOutputFormatHint] = useState<string | undefined>(undefined)
  const [revPrompt, setRevPrompt] = useState<string | null>(null)
  const [requestLog, setRequestLog] = useState('')
  const [lastB64, setLastB64] = useState<string | null>(null)

  const canRun = prompt.trim().length > 0

  const downloadMime = useMemo(
    () => mimeFromFormat(outputFormatHint),
    [outputFormatHint],
  )
  const downloadExt = useMemo(() => extFromFormat(outputFormatHint), [outputFormatHint])

  const { setActivity } = useLiveHerActivity()
  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (loading) {
      setActivity('gptImage2', { title: 'GPT Image 생성', phase: 'running', ...ws })
      return
    }
    if (preview || lastB64) {
      setActivity('gptImage2', {
        title: 'GPT Image',
        phase: 'done',
        done: 1,
        total: 1,
        ...ws,
      })
    } else {
      setActivity('gptImage2', null)
    }
  }, [loading, preview, lastB64, character, spot, setActivity])

  async function runHealthProbe() {
    setHealthLoading(true)
    try {
      const res = await fetch('/api/liveher/openai/health')
      const text = await res.text()
      let data: unknown
      try {
        data = JSON.parse(text) as unknown
      } catch {
        data = { parseError: '응답이 JSON 이 아님', raw: text.slice(0, 4000) }
      }
      const label = res.ok ? `[Health HTTP ${res.status}]` : `[Health HTTP ${res.status}] 실패`
      setRequestLog(
        `${label}\n${typeof data === 'object' && data !== null ? JSON.stringify(data, null, 2) : String(data)}\n\n(참고: 성공만으로 이미지 생성이 120초 안에 끝난다는 뜻은 아닙니다.)`,
      )
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setRequestLog(`Health 요청 예외:\n${msg}`)
    } finally {
      setHealthLoading(false)
    }
  }

  async function run() {
    const p = prompt.trim()
    setRequestLog('')
    setRevPrompt(null)
    setPreview(null)
    setLastB64(null)

    if (!p) {
      setRequestLog('프롬프트를 입력하세요.')
      return
    }

    if (second && !first) {
      setRequestLog('두 번째 이미지만 올려둘 수 없습니다. 먼저 첫 번째 이미지를 선택하거나, 둘 다 비워 주세요.')
      return
    }

    setLoading(true)
    try {
      const fd = new FormData()
      fd.append('prompt', p)
      if (first) fd.append('image_first', first)
      if (second) fd.append('image_second', second)

      const res = await fetch('/api/liveher/openai/gpt-image-2', {
        method: 'POST',
        body: fd,
      })

      const text = await res.text()
      let data: unknown
      try {
        data = JSON.parse(text) as unknown
      } catch {
        data = { parseError: '응답이 JSON 이 아님', raw: text.slice(0, 4000) }
      }

      if (!res.ok) {
        setRequestLog(
          `[HTTP ${res.status}]\n${typeof data === 'object' && data !== null ? JSON.stringify(data, null, 2) : String(data)}`,
        )
        return
      }

      const ok = data as GptImgSuccess
      const b64 = ok.images?.[0]?.b64_json
      if (!b64) {
        setRequestLog(`성공 플래그이나 이미지 데이터가 비어 있습니다.\n${JSON.stringify(data, null, 2)}`)
        return
      }

      const fmt = ok.output_format
      setOutputFormatHint(fmt)
      setLastB64(b64)

      const mime = mimeFromFormat(fmt)
      setPreview(`data:${mime};base64,${b64}`)

      const rp = ok.images?.[0]?.revised_prompt
      if (rp) setRevPrompt(rp)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setRequestLog(`요청 예외:\n${msg}`)
    } finally {
      setLoading(false)
    }
  }

  function download() {
    if (!lastB64) return
    const blob = base64ToBlob(lastB64, downloadMime)
    const url = URL.createObjectURL(blob)
    try {
      const a = document.createElement('a')
      a.href = url
      a.download = `gpt-image-2-${formatNowSlug()}.${downloadExt}`
      a.rel = 'noopener'
      document.body.appendChild(a)
      a.click()
      a.remove()
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  return (
    <section className="panel">
      <p className="sub panel-intro">
        OpenAI Image API (<code>gpt-image-2</code>). 참조 이미지가 없으면 텍스트만 생성합니다. 첫 번째·두 번째
        순서대로 업로드하면 수정·레퍼런스 편집 API로 전송됩니다. 출력 해상도는 기본{' '}
        <code>1024x1536</code>(포트레이트; FormData 에 <code>size</code> 를 보내면 덮어씁니다). 서버에는{' '}
        <code>OPENAI_API_KEY</code> 가 필요합니다. 아래 <strong>OpenAI 연결 확인</strong> 으로 키·
        <code>/v1/models</code> 응답만 빠르게 점검할 수 있습니다(이미지 생성과 별개). 한 번 생성·편집은 서버 타임아웃 기본{' '}
        <strong>15분</strong>(<code>OPENAI_IMAGE_TIMEOUT_MS</code> 로 조정)까지 대기합니다. 출력은 브라우저에서 확인·저장합니다(폴더 자동 저장 없음).
      </p>

      <label className="field">
        <span>프롬프트</span>
        <textarea
          rows={6}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="장면 설명 또는 편집 지시..."
        />
      </label>

      <label className="field">
        <span>첫 번째 이미지 (선택)</span>
        <input
          type="file"
          accept="image/*"
          onChange={(e) => setFirst(e.target.files?.[0] ?? null)}
        />
      </label>

      <label className="field">
        <span>두 번째 이미지 (선택, 첫 번째 다음 순서로 전달)</span>
        <input
          type="file"
          accept="image/*"
          onChange={(e) => setSecond(e.target.files?.[0] ?? null)}
        />
      </label>

      <button type="button" disabled={loading || healthLoading} onClick={() => void runHealthProbe()}>
        {healthLoading ? '연결 확인 중…' : 'OpenAI 연결 확인 (/v1/models)'}
      </button>
      {' '}
      <button type="button" disabled={loading || healthLoading || !canRun} onClick={() => void run()}>
        {loading ? '생성 중…' : '생성 실행'}
      </button>

      {preview && (
        <figure style={{ marginTop: '1rem' }}>
          <img src={preview} alt="GPT Image 결과" style={{ maxWidth: '100%', borderRadius: 8 }} />
          <figcaption className="sub" style={{ marginTop: '0.5rem' }}>
            <button type="button" onClick={() => download()}>
              컴퓨터에 저장 (다운로드)
            </button>
          </figcaption>
        </figure>
      )}

      {revPrompt && (
        <label className="field">
          <span>모델이 개정한 프롬프트 (있을 때만)</span>
          <textarea readOnly rows={3} value={revPrompt} />
        </label>
      )}

      <label className="field">
        <span>오류·진단 로그</span>
        <textarea readOnly rows={10} value={requestLog} placeholder="OpenAI 연결 확인 또는 실행 실패 시 내용이 여기에 표시됩니다." />
      </label>
    </section>
  )
}
