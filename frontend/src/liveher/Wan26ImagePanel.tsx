import { useCallback, useEffect, useState } from 'react'
import { useLiveHerActivity, formatActivityWorkspaceLabel } from '../context/LiveHerActivityContext'
import { useWorkspace } from '../context/WorkspaceContext'

const DEFAULT_SIZE = '1024*1536'

/** `1024*1536` 또는 `1024 x 1536` → `1024*1536` */
function normalizeWan26Size(raw: string): string | null {
  const s = raw.trim().replace(/\s+/g, '')
  const m = s.match(/^(\d+)\s*[*xX]\s*(\d+)$/)
  if (!m) return null
  const w = m[1]
  const h = m[2]
  if (w === '0' || h === '0') return null
  return `${w}*${h}`
}

/**
 * MuleRouter Wan 2.6 Image-to-Image ([docs](https://www.mulerouter.ai/docs/api-reference/endpoint/alibaba/wan2.6-image/generation)).
 * 레퍼런스 2장, 포지티브/네거티브, 출력 `size` 는 사용자 지정(기본 1024×1536).
 */
export default function Wan26ImagePanel() {
  const { character, spot } = useWorkspace()
  const [image1, setImage1] = useState<File | null>(null)
  const [image2, setImage2] = useState<File | null>(null)
  const [prompt, setPrompt] = useState('')
  const [negativePrompt, setNegativePrompt] = useState('')
  const [size, setSize] = useState(DEFAULT_SIZE)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [outUrls, setOutUrls] = useState<string[]>([])
  const [requestId, setRequestId] = useState<string | null>(null)
  const [elapsedLabel, setElapsedLabel] = useState<string | null>(null)

  const { setActivity } = useLiveHerActivity()
  useEffect(() => {
    const wl = formatActivityWorkspaceLabel(character, spot)
    const ws = wl ? { workspaceLabel: wl } : {}
    if (loading) {
      setActivity('wan26Image', { title: 'Wan 2.6 I2I', phase: 'running', ...ws })
      return
    }
    if (outUrls.length > 0) {
      setActivity('wan26Image', {
        title: 'Wan 2.6 I2I',
        phase: 'done',
        done: outUrls.length,
        total: outUrls.length,
        ...ws,
      })
    } else {
      setActivity('wan26Image', null)
    }
  }, [loading, outUrls.length, character, spot, setActivity])

  const onSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      setError(null)
      setOutUrls([])
      setRequestId(null)
      setElapsedLabel(null)

      if (!image1 || !image2) {
        setError('이미지 두 장을 모두 선택하세요.')
        return
      }
      const p = prompt.trim()
      if (!p) {
        setError('포지티브 프롬프트를 입력하세요.')
        return
      }

      const sizeNorm = normalizeWan26Size(size)
      if (!sizeNorm) {
        setError('해상도는 가로*세로 숫자 형식이어야 합니다. 예: 1024*1536')
        return
      }

      setLoading(true)
      const t0 = performance.now()
      try {
        const fd = new FormData()
        fd.append('prompt', p)
        if (negativePrompt.trim() !== '') {
          fd.append('negative_prompt', negativePrompt.trim())
        }
        fd.append('size', sizeNorm)
        fd.append('n', '1')
        fd.append('images', image1)
        fd.append('images', image2)

        const res = await fetch('/api/wan26-image', {
          method: 'POST',
          body: fd,
          cache: 'no-store',
        })
        const data = (await res.json()) as {
          error?: string
          imageUrl?: string
          imageUrls?: string[]
          requestId?: string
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
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : '요청 실패')
      } finally {
        setLoading(false)
        setElapsedLabel(
          `${((performance.now() - t0) / 1000).toFixed(1)}초`,
        )
      }
    },
    [image1, image2, prompt, negativePrompt, size],
  )

  return (
    <section className="panel">
      <form className="form" onSubmit={onSubmit}>
        <p className="sub hint" style={{ margin: 0 }}>
          Alibaba <strong>Wan 2.6 Image-to-Image</strong> (MuleRouter). 레퍼런스{' '}
          <strong>2장</strong>, 출력 해상도는 아래에서 설정(기본{' '}
          <code>{DEFAULT_SIZE}</code>). API 권장: 총 픽셀 대략 768²~1440², 비율 1:4~4:1. Upstream{' '}
          <code>safety_filter</code> 기본 <strong>끔</strong>(false).{' '}
          <a
            href="https://www.mulerouter.ai/docs/api-reference/endpoint/alibaba/wan2.6-image/generation"
            target="_blank"
            rel="noreferrer"
          >
            API 문서
          </a>
        </p>

        <label className="field">
          <span>이미지 1</span>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null
              setImage1(f)
              e.target.value = ''
            }}
          />
          {image1 && (
            <span className="meta" style={{ marginTop: 4 }}>
              {image1.name}
            </span>
          )}
        </label>

        <label className="field">
          <span>이미지 2</span>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null
              setImage2(f)
              e.target.value = ''
            }}
          />
          {image2 && (
            <span className="meta" style={{ marginTop: 4 }}>
              {image2.name}
            </span>
          )}
        </label>

        {(image1 || image2) && (
          <p className="meta">
            <button
              type="button"
              className="wan26-file-list__clear"
              onClick={() => {
                setImage1(null)
                setImage2(null)
              }}
            >
              이미지 선택 초기화
            </button>
          </p>
        )}

        <label className="field">
          <span>
            출력 해상도 (<code>가로*세로</code>, 예: 1024*1536)
          </span>
          <input
            type="text"
            value={size}
            onChange={(e) => setSize(e.target.value)}
            placeholder={DEFAULT_SIZE}
            autoComplete="off"
            spellCheck={false}
            disabled={loading}
          />
          <span className="meta" style={{ display: 'block', marginTop: 4 }}>
            빠른 선택:{' '}
            {(
              [
                ['1024*1536', '2:3'],
                ['1280*1280', '1:1'],
                ['1280*720', '16:9'],
                ['720*1280', '9:16'],
              ] as const
            ).map(([v, label], i) => (
              <span key={v}>
                {i > 0 ? ' · ' : ''}
                <button
                  type="button"
                  className="toggle-btn"
                  style={{ marginRight: 2 }}
                  disabled={loading}
                  onClick={() => setSize(v)}
                >
                  {label} ({v})
                </button>
              </span>
            ))}
          </span>
        </label>

        <label className="field">
          <span>포지티브 프롬프트</span>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={5}
            required
            placeholder="원하는 편집·합성·스타일을 서술하세요."
          />
        </label>

        <label className="field">
          <span>네거티브 프롬프트 (선택)</span>
          <textarea
            value={negativePrompt}
            onChange={(e) => setNegativePrompt(e.target.value)}
            rows={2}
            placeholder="예: blurry, low quality, distorted"
          />
        </label>

        <div className="field">
          <button type="submit" disabled={loading}>
            {loading ? '생성 중…' : '생성 (n=1)'}
          </button>
        </div>

        {error && <p className="err">{error}</p>}
        {elapsedLabel && !loading && (
          <p className="meta">소요: {elapsedLabel}</p>
        )}
        {requestId && (
          <p className="meta">
            task: <code>{requestId}</code>
          </p>
        )}

        {outUrls.length > 0 && (
          <div className="field">
            <span>결과</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
              {outUrls.map((url, i) => (
                <figure key={`${url}-${i}`} style={{ margin: 0, maxWidth: 360 }}>
                  <a href={url} target="_blank" rel="noreferrer">
                    <img
                      src={url}
                      alt={`result ${i + 1}`}
                      style={{ maxWidth: '100%', height: 'auto', borderRadius: 4 }}
                    />
                  </a>
                  <figcaption className="meta" style={{ marginTop: 4 }}>
                    #{i + 1}{' '}
                    <a href={url} target="_blank" rel="noreferrer">
                      원본 URL
                    </a>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        )}
      </form>
    </section>
  )
}
