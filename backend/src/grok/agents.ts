import { readdir, readFile } from 'fs/promises'
import { basename, extname, relative, resolve } from 'path'

const GROK_AGENTS_DIR = resolve(process.cwd(), 'data', 'grok')

export type GrokAgentInfo = {
  id: string
  label: string
}

function isSafeAgentId(id: string): boolean {
  const name = basename(id)
  return name === id && /\.md$/i.test(name) && !name.startsWith('.')
}

function resolveAgentPath(id: string): string {
  if (!isSafeAgentId(id)) {
    throw new Error('Unknown grok agent')
  }
  const full = resolve(GROK_AGENTS_DIR, id)
  const rel = relative(GROK_AGENTS_DIR, full)
  if (!rel || rel.startsWith('..') || rel.includes('..')) {
    throw new Error('Unknown grok agent')
  }
  return full
}

export async function listGrokAgents(): Promise<GrokAgentInfo[]> {
  const entries = await readdir(GROK_AGENTS_DIR, { withFileTypes: true })
  return entries
    .filter((e) => e.isFile() && extname(e.name).toLowerCase() === '.md')
    .map((e) => ({
      id: e.name,
      label: e.name.replace(/\.md$/i, ''),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en'))
}

export async function readGrokAgent(id: string): Promise<string> {
  const content = await readFile(resolveAgentPath(id), 'utf-8')
  const trimmed = content.trim()
  if (!trimmed) {
    throw new Error(`Grok agent is empty: ${id}`)
  }
  return trimmed
}
