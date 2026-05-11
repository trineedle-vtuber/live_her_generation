import { Router } from 'express'
import { readdir, readFile, writeFile, unlink, mkdir } from 'fs/promises'
import { join } from 'path'

export const presetsRouter = Router()

const PRESETS_DIR = join(process.cwd(), 'presets')

function sanitizeFilename(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim()
}

async function ensureDir(): Promise<void> {
  await mkdir(PRESETS_DIR, { recursive: true })
}

presetsRouter.get('/', async (_req, res) => {
  try {
    await ensureDir()
    const files = await readdir(PRESETS_DIR)
    const presets: Array<{ name: string; createdAt?: string; updatedAt?: string }> =
      []

    for (const file of files) {
      if (!file.endsWith('.json')) continue
      try {
        const raw = await readFile(join(PRESETS_DIR, file), 'utf-8')
        const data = JSON.parse(raw) as Record<string, unknown>
        presets.push({
          name: typeof data.name === 'string' ? data.name : file.replace('.json', ''),
          createdAt: typeof data.createdAt === 'string' ? data.createdAt : undefined,
          updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : undefined,
        })
      } catch {
        continue
      }
    }

    res.json({ success: true, presets })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'list failed'
    res.status(500).json({ success: false, error: msg })
  }
})

presetsRouter.get('/:name', async (req, res) => {
  const filename = sanitizeFilename(req.params.name) + '.json'
  const filePath = join(PRESETS_DIR, filename)
  try {
    const raw = await readFile(filePath, 'utf-8')
    res.json({ success: true, preset: JSON.parse(raw) })
  } catch {
    res.status(404).json({ success: false, error: 'Preset not found' })
  }
})

presetsRouter.post('/', async (req, res) => {
  try {
    const preset = req.body as Record<string, unknown>
    if (!preset?.name || typeof preset.name !== 'string') {
      res.status(400).json({ success: false, error: 'name is required' })
      return
    }

    await ensureDir()
    const now = new Date().toISOString()
    preset.createdAt = now
    preset.updatedAt = now

    const filename = sanitizeFilename(preset.name) + '.json'
    await writeFile(
      join(PRESETS_DIR, filename),
      JSON.stringify(preset, null, 2),
      'utf-8',
    )
    res.json({ success: true, preset })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'save failed'
    res.status(500).json({ success: false, error: msg })
  }
})

presetsRouter.put('/:name', async (req, res) => {
  const filename = sanitizeFilename(req.params.name) + '.json'
  const filePath = join(PRESETS_DIR, filename)

  try {
    await readFile(filePath)
  } catch {
    res.status(404).json({ success: false, error: 'Preset not found' })
    return
  }

  try {
    const preset = req.body as Record<string, unknown>
    preset.updatedAt = new Date().toISOString()

    const newFilename = sanitizeFilename(String(preset.name ?? req.params.name)) + '.json'
    const newPath = join(PRESETS_DIR, newFilename)

    if (newFilename !== filename) {
      try {
        await unlink(filePath)
      } catch {
        /* ignore */
      }
    }

    await writeFile(newPath, JSON.stringify(preset, null, 2), 'utf-8')
    res.json({ success: true, preset })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'update failed'
    res.status(500).json({ success: false, error: msg })
  }
})

presetsRouter.delete('/:name', async (req, res) => {
  const filename = sanitizeFilename(req.params.name) + '.json'
  const filePath = join(PRESETS_DIR, filename)
  try {
    await unlink(filePath)
    res.json({ success: true })
  } catch {
    res.status(404).json({ success: false, error: 'Preset not found' })
  }
})
