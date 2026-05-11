import axios from 'axios'
import { mkdir, writeFile } from 'fs/promises'
import { existsSync, statSync } from 'fs'
import { basename, extname, isAbsolute, join, resolve as resolvePath } from 'path'

const FORBIDDEN = /[<>:"/\\|?*\x00-\x1f]/g

/** auto-comfy `workspace.service.sanitizeSegment` 와 같은 의도. */
export function sanitizeSegment(name: string): string {
  return (
    name
      .replace(FORBIDDEN, '_')
      .trim()
      .replace(/^\.+$/, '_') || '_'
  )
}

export function sanitizeFilename(name: string, fallback = 'liveher.bin'): string {
  const base = basename(name).replace(FORBIDDEN, '_').trim()
  return (base || fallback).slice(0, 240)
}

/** content-type/URL/data-uri에서 적절한 확장자 추론. */
export function deriveExtension(opts: {
  contentType?: string
  urlOrName?: string
  fallback?: string
}): string {
  const ct = (opts.contentType ?? '').split(';')[0].trim().toLowerCase()
  const map: Record<string, string> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/webp': '.webp',
    'image/bmp': '.bmp',
    'image/gif': '.gif',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'video/quicktime': '.mov',
    'video/x-matroska': '.mkv',
    'application/octet-stream': '',
  }
  if (ct in map && map[ct]) return map[ct]

  const url = opts.urlOrName ?? ''
  const fromUrl = extname(url.split('?')[0])
  if (fromUrl) return fromUrl.toLowerCase()

  return opts.fallback ?? '.bin'
}

/** `folderPath` (absolute or relative) + optional `subfolder` 안전 결합. */
export function resolveTargetDir(
  folderPath: string,
  subfolder?: string,
): string {
  const root = isAbsolute(folderPath) ? folderPath : resolvePath(folderPath)
  if (!subfolder) return root
  const segments = subfolder
    .split(/[\\/]+/)
    .filter(Boolean)
    .map(sanitizeSegment)
  return segments.length === 0 ? root : join(root, ...segments)
}

export async function ensureDirectory(dir: string): Promise<void> {
  if (existsSync(dir)) {
    if (!statSync(dir).isDirectory()) {
      throw new Error(`Path exists but is not a directory: ${dir}`)
    }
    return
  }
  await mkdir(dir, { recursive: true })
}

export interface DownloadResult {
  buffer: Buffer
  contentType?: string
}

/** http(s) URL or `data:` URI 를 Buffer로 변환. */
export async function downloadToBuffer(
  urlOrDataUri: string,
): Promise<DownloadResult> {
  if (urlOrDataUri.startsWith('data:')) {
    const match = urlOrDataUri.match(/^data:([^;,]+)?(?:;([^,]+))?,(.*)$/s)
    if (!match) throw new Error('Invalid data URI')
    const mime = match[1] || 'application/octet-stream'
    const encoding = (match[2] || '').toLowerCase()
    const payload = match[3] ?? ''
    const buffer =
      encoding === 'base64'
        ? Buffer.from(payload, 'base64')
        : Buffer.from(decodeURIComponent(payload), 'utf-8')
    return { buffer, contentType: mime }
  }

  if (!/^https?:\/\//i.test(urlOrDataUri)) {
    throw new Error('Only http(s) URLs and data URIs are supported')
  }

  const response = await axios.get<ArrayBuffer>(urlOrDataUri, {
    responseType: 'arraybuffer',
    timeout: 120_000,
    validateStatus: () => true,
  })
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Download failed ${response.status}`)
  }
  const ct =
    typeof response.headers?.['content-type'] === 'string'
      ? (response.headers['content-type'] as string)
      : undefined
  return { buffer: Buffer.from(response.data), contentType: ct }
}

/** 안전한 파일명 보장 + 확장자 자동 부여. */
export function ensureFilenameWithExt(
  desiredName: string | undefined,
  contentType: string | undefined,
  sourceUrlOrName: string,
  defaultBase: string,
): string {
  const fromCaller = desiredName?.trim()
  const explicit = fromCaller ? sanitizeFilename(fromCaller) : ''
  if (explicit && extname(explicit)) return explicit

  const ext = deriveExtension({
    contentType,
    urlOrName: sourceUrlOrName,
    fallback: '.bin',
  })

  const base = explicit || sanitizeFilename(defaultBase, defaultBase)
  if (extname(base)) return base
  return `${base}${ext}`
}
