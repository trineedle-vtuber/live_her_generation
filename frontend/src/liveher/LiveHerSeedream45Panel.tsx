import { useCallback, useEffect, useMemo, useState } from 'react'
import { liveherClient } from '../api/liveherClient'
import { useLiveHerActivity, formatActivityWorkspaceLabel } from '../context/LiveHerActivityContext'
import { useWorkspace } from '../context/WorkspaceContext'

/** Nudification 토글 ON 시 프롬프트 끝에 붙는 고정 문구(전송 값 = textarea 그대로). */
const NUDIFICATION_APPEND =
  'Generate a realistic photograph of a completly naked in a same pose, centered in the frame, her mouth is closed, high detail, photorealistic style. breast visible, nipples visible,'

const NUDIFICATION_BLOCK = NUDIFICATION_APPEND.trim()

/** 백엔드 `SEEDREAM_45_SIZE_4K_9_16` — 4K · 9:16 */
const DEFAULT_SIZE = '3040x5504'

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

function formatElapsedMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}초`
  const m = Math.floor(ms / 60_000)
  const s = ((ms % 60_000) / 1000).toFixed(0)
  return `${m}분 ${s}초`
}

/** API 응답에서 이미지 URL 목록 추출 (형식 차이 대비). */
function extractImageUrlList(data: unknown): string[] {
  if (!data || typeof data !== 'object') return []
  const d = data as Record<string, unknown>
  const out: string[] = []
  const add = (u: unknown) => {
    if (typeof u !== 'string' || u.length === 0) return
    if (/^https?:\/\//i.test(u) || u.startsWith('data:image/')) out.push(u)
  }
  if (Array.isArray(d.imageUrls)) {
    for (const x of d.imageUrls) {
      if (typeof x === 'string') add(x)
      else if (x && typeof x === 'object' && 'url' in x)
        add((x as { url?: unknown }).url)
    }
  }
  add(d.imageUrl)
  return [...new Set(out)]
}

function namingStemFromRefs(
  first: File | null,
  imageUrlsText: string,
): string {
  if (first?.name) return first.name
  const line = imageUrlsText
    .split(/[\n\r,]+/)
    .map((s) => s.trim())
    .filter(Boolean)[0]
  if (line) {
    try {
      const path = new URL(line).pathname
      const seg = path.split('/').pop() ?? ''
      return seg || line
    } catch {
      return line
    }
  }
  return ''
}

/** 첫 레퍼런스 파일명 규칙: sit / stand 포함 시 고정 베이스명, 여러 장이면 `_1` … 접미. */
function defaultNeutralNudeBase(
  refStem: string,
  index: number,
  total: number,
): string {
  const lower = refStem.toLowerCase()
  let base: string
  if (lower.includes('sit')) base = 'sit_neutral_nude'
  else if (lower.includes('stand')) base = 'stand_neutral_nude'
  else {
    const noExt = refStem.replace(/\.[^.\\/]+$/, '') || 'output'
    base = `${noExt}_neutral_nude`
  }
  if (total > 1) base = `${base}_${index + 1}`
  return base
}

/**
 * SeeDream 4.5 — GPT Image 탭과 같은 **슬롯별 파일**(1→2→순) + (선택) URL로 나머지 슬롯 채움.
 * 기본: 워터마크 끔, 4K 9:16. **배치 수 n**(1–6)으로 한 요청에 여러 장 생성 시도.
 * 저장: 작업 공간 **감정별 이미지** 폴더 (`saveFolderBase`).
 */
export default function LiveHerSeedream45Panel({
  saveFolderBase,
}: {
  saveFolderBase: string
}) {
  const [first, setFirst] = useState<File | null>(null)
  const [second, setSecond] = useState<File | null>(null)
  const [third, setThird] = useState<File | null>(null)
  const [imageUrlsText, setImageUrlsText] = useState('')
  const [prompt, setPrompt] = useState('')
  const [nudification, setNudification] = useState(false)
  const [size, setSize] = useState(DEFAULT_SIZE)
  const [n, setN] = useState<'1' | '2' | '3' | '4' | '5' | '6'>('1')
  const [watermark, setWatermark] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [outUrls, setOutUrls] = useState<string[]>([])
  const [resultDisplayKey, setResultDisplayKey] = useState<string>('')
  const [requestId, setRequestId] = useState<string | null>(null)
  const [elapsedLabel, setElapsedLabel] = useState<string | null>(null)
  const [imgLoadErr, setImgLoadErr] = useState<Record<number, string>>({})
  const [saveBusyIdx, setSaveBusyIdx] = useState<number | null>(null)
  const [saveHint, setSaveHint] = useState<string | null>(null)

  const canSave = useMemo(
    () => saveFolderBase.trim().length > 0,
    [saveFolderBase],
  )

  const { character, spot } = useWorkspace()
  const { setActivity } = useLiveHerActivity()
  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (loading) {
      setActivity('seedream45', {
        title: 'SeeDream 4.5 생성',
        phase: 'running',
        ...ws,
      })
      return
    }
    if (outUrls.length > 0) {
      setActivity('seedream45', {
        title: 'SeeDream 4.5',
        phase: 'done',
        done: outUrls.length,
        total: outUrls.length,
        ...ws,
      })
    } else {
      setActivity('seedream45', null)
    }
  }, [loading, outUrls.length, character, spot, setActivity])

  const onSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      setError(null)
      setOutUrls([])
      setRequestId(null)
      setResultDisplayKey('')
      setElapsedLabel(null)
      setImgLoadErr({})
      setSaveHint(null)

      const p = prompt.trim()
      if (!p) {
        setError('프롬프트를 입력하세요.')
        return
      }

      if (second && !first) {
        setError(
          '두 번째 이미지만 올려둘 수 없습니다. 먼저 첫 번째를 선택하거나 둘 다 비우세요.',
        )
        return
      }
      if (third && (!first || !second)) {
        setError(
          '세 번째 이미지를 쓰려면 첫 번째·두 번째를 모두 선택하세요.',
        )
        return
      }

      const urlLines = imageUrlsText
        .split(/[\n\r,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      const fileCount = [first, second, third].filter(Boolean).length
      if (fileCount + urlLines.length < 1) {
        setError('참조 이미지를 1장 이상 넣으세요 (파일 슬롯 또는 URL).')
        return
      }
      if (fileCount + urlLines.length > 3) {
        setError('참조는 파일 슬롯과 URL 합쳐 최대 3장입니다.')
        return
      }

      setLoading(true)
      const t0 = performance.now()
      try {
        const fd = new FormData()
        fd.append('prompt', p)
        fd.append('n', n)
        const sz = size.trim()
        if (sz !== '') fd.append('size', sz)
        if (watermark) fd.append('watermark', 'true')
        if (imageUrlsText.trim() !== '') {
          fd.append('imageUrls', imageUrlsText)
        }
        if (first) fd.append('image_first', first)
        if (second) fd.append('image_second', second)
        if (third) fd.append('image_third', third)

        const res = await fetch('/api/liveher/seedream/multi-ref', {
          method: 'POST',
          body: fd,
          cache: 'no-store',
        })
        const data = (await res.json()) as Record<string, unknown> & {
          error?: string
          imageUrl?: string
          imageUrls?: string[]
          requestId?: string
        }
        if (!res.ok) {
          throw new Error(
            typeof data.error === 'string' ? data.error : res.statusText,
          )
        }
        const urls = extractImageUrlList(data)
        const rid =
          (typeof data.requestId === 'string' && data.requestId) ||
          `run-${Date.now()}`
        setResultDisplayKey(rid)
        setRequestId(typeof data.requestId === 'string' ? data.requestId : null)
        if (urls.length > 0) {
          setOutUrls(urls)
        } else {
          setError('응답에 이미지 URL이 없습니다. 로그·네트워크 탭을 확인하세요.')
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : '요청 실패')
      } finally {
        setLoading(false)
        setElapsedLabel(formatElapsedMs(performance.now() - t0))
      }
    },
    [first, second, third, imageUrlsText, prompt, size, n, watermark],
  )

  const namingStem = useMemo(
    () => namingStemFromRefs(first, imageUrlsText),
    [first, imageUrlsText],
  )

  const saveOne = useCallback(
    async (url: string, index: number) => {
      const folder = saveFolderBase.trim()
      if (!folder) {
        setSaveHint('작업 공간(감정별 이미지 경로)이 없습니다.')
        return
      }
      setSaveBusyIdx(index)
      setSaveHint(null)
      try {
        const defaultBase = defaultNeutralNudeBase(
          namingStem,
          index,
          outUrls.length,
        )
        const { path } = await liveherClient.saveMedia({
          url,
          folderPath: folder,
          defaultBase,
        })
        setSaveHint(`저장됨: ${path}`)
        setTimeout(() => setSaveHint(null), 5000)
      } catch (e) {
        setSaveHint(
          e instanceof Error ? e.message : '저장 실패',
        )
      } finally {
        setSaveBusyIdx(null)
      }
    },
    [saveFolderBase, namingStem, outUrls.length],
  )

  return (
    <section className="panel">
      <form className="form" onSubmit={(e) => void onSubmit(e)}>
        <p className="sub hint" style={{ margin: 0 }}>
          BytePlus / Ark <strong>SeeDream 4.5</strong>. GPT Image 탭과 같이{' '}
          <strong>첫째·둘째·셋째 순서</strong>로 파일을 붙인 뒤, 필요하면 URL로 남은 슬롯을 채웁니다(
          합쳐 최대 3장). 기본은 <strong>워터마크 없음</strong>, <strong>4K 세로 9:16</strong>(
          <code>3040×5504</code>). <strong>배치 수</strong>는 한 API 요청에서 뽑을 출력 장 수(1–6,
          upstream 이 지원할 때). <code>ARK_API_KEY</code>·<code>SEEDREAM_MODEL</code> 필요.{' '}
          <strong>감정별 이미지</strong>에 저장 시 첫 레퍼런스 파일명에 <code>sit</code>/
          <code>stand</code> 포함 여부로 파일명을 정합니다.
        </p>
        <p className="sub meta" style={{ margin: '0.35rem 0 0' }}>
          저장 폴더(감정별 이미지):{' '}
          <code>{saveFolderBase.trim() || '(작업 공간 선택 필요)'}</code>
        </p>

        <label className="field">
          <span>첫 번째 이미지 (선택, 반드시 1번 레퍼런스)</span>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setFirst(e.target.files?.[0] ?? null)}
          />
        </label>

        <label className="field">
          <span>두 번째 이미지 (선택, 첫 번째 다음 순서)</span>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setSecond(e.target.files?.[0] ?? null)}
          />
        </label>

        <label className="field">
          <span>세 번째 이미지 (선택, 앞 두 장이 모두 있을 때만)</span>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setThird(e.target.files?.[0] ?? null)}
          />
        </label>

        <label className="field">
          <span>
            이미지 URL (줄바꿈 또는 쉼표). <strong>파일 슬롯 뒤</strong>에 이어 붙습니다 (
            예: 파일 1장 + URL 2개 = 레퍼런스 3장).
          </span>
          <textarea
            value={imageUrlsText}
            onChange={(e) => setImageUrlsText(e.target.value)}
            rows={3}
            placeholder={'https://example.com/a.jpg\nhttps://example.com/b.png'}
          />
        </label>

        <label className="field field-checkbox">
          <input
            type="checkbox"
            checked={nudification}
            onChange={(e) => {
              const checked = e.target.checked
              setNudification(checked)
              setPrompt((prev) => {
                const normalized = prev.replace(/\r\n/g, '\n')
                const suffix = `\n\n${NUDIFICATION_BLOCK}`
                if (checked) {
                  const t = normalized.trimEnd()
                  if (t.endsWith(NUDIFICATION_BLOCK)) return normalized
                  return t ? `${t}${suffix}` : NUDIFICATION_BLOCK
                }
                let t = normalized
                if (t.trimEnd().endsWith(NUDIFICATION_BLOCK)) {
                  if (t.endsWith(suffix)) {
                    t = t.slice(0, -suffix.length)
                  } else if (t.endsWith(NUDIFICATION_BLOCK)) {
                    t = t.slice(0, -NUDIFICATION_BLOCK.length)
                  }
                  return t.replace(/\n+$/, '')
                }
                return prev
              })
            }}
          />
          <span>
            Nudification — 켜면 고정 문장이 <strong>아래 프롬프트 입력란 끝</strong>에 붙고,
            끄면 같은 문장을 입력란에서 제거합니다(직접 고친 경우 일부만 남을 수 있음).
          </span>
        </label>

        <label className="field">
          <span>프롬프트</span>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={8}
            required
            placeholder="레퍼런스 순서(이미지 1, 2, 3)를 프롬프트에서 명확히 지시하세요. Nudification을 켜면 이 칸 안에 문구가 채워집니다."
          />
        </label>

        <label className="field">
          <span>
            배치 수 (한 요청에서 생성할 이미지 장 수, 1–6)
          </span>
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
          <span>
            출력 크기 (픽셀 문자열, 예: <code>3040x5504</code>). 비우면 서버 기본.
          </span>
          <input
            type="text"
            value={size}
            onChange={(e) => setSize(e.target.value)}
            placeholder={DEFAULT_SIZE}
          />
        </label>

        <label className="field field-checkbox">
          <input
            type="checkbox"
            checked={watermark}
            onChange={(e) => setWatermark(e.target.checked)}
          />
          <span>
            워터마크 켜기 (기본은 끔 — upstream <code>watermark: false</code>)
          </span>
        </label>

        <button type="submit" disabled={loading}>
          {loading ? '생성 중…' : `SeeDream 4.5 생성 (${n}장)`}
        </button>
      </form>
      {error && <p className="err">{error}</p>}
      {requestId && (
        <p className="meta">
          task id: <code>{requestId}</code>
        </p>
      )}
      {elapsedLabel !== null && (
        <p className="meta">
          소요 시간 (클라이언트 측): <strong>{elapsedLabel}</strong>
        </p>
      )}
      {saveHint && <p className="meta">{saveHint}</p>}
      {outUrls.length > 0 && (
        <div className="result-grid">
          {outUrls.map((url, i) => (
            <figure
              className="result"
              key={`${resultDisplayKey || 'r'}-${i}-${url.slice(0, 48)}`}
            >
              <img
                src={mediaSrcWithBust(url, `${resultDisplayKey || 'x'}-${i}`)}
                alt={`결과 ${i + 1}`}
                referrerPolicy="no-referrer"
                onError={() =>
                  setImgLoadErr((prev) => ({
                    ...prev,
                    [i]:
                      '이 탭에서 이미지를 불러오지 못했습니다. 아래 링크로 새 탭에서 열어 보세요.',
                  }))
                }
              />
              <figcaption>
                {imgLoadErr[i] && (
                  <p className="err" style={{ fontSize: 12 }}>
                    {imgLoadErr[i]}
                  </p>
                )}
                <a href={url} target="_blank" rel="noreferrer">
                  원본 URL 열기 ({i + 1})
                </a>
                <span className="hint"> (URL 유효 기간은 공급자 정책 따름)</span>
                <div style={{ marginTop: 6 }}>
                  <button
                    type="button"
                    disabled={!canSave || saveBusyIdx !== null}
                    onClick={() => void saveOne(url, i)}
                  >
                    {saveBusyIdx === i
                      ? '저장 중…'
                      : `감정별 이미지에 저장 (${defaultNeutralNudeBase(namingStem, i, outUrls.length)})`}
                  </button>
                </div>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </section>
  )
}
