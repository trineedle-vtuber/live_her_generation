import type { CharacterPreset, PresetSummary } from '../types/characterPreset'

async function parseJson<T>(res: Response): Promise<T> {
  return res.json() as Promise<T>
}

class PresetsClient {
  async listPresets(): Promise<PresetSummary[]> {
    const res = await fetch('/api/presets')
    const data = await parseJson<{ success?: boolean; presets?: PresetSummary[] }>(
      res,
    )
    if (!data.success) throw new Error('Failed to list presets')
    return data.presets ?? []
  }

  async getPreset(name: string): Promise<CharacterPreset> {
    const res = await fetch(`/api/presets/${encodeURIComponent(name)}`)
    const data = await parseJson<{
      success?: boolean
      preset?: CharacterPreset
      error?: string
    }>(res)
    if (!data.success) throw new Error(data.error || 'Preset not found')
    return data.preset!
  }

  async savePreset(preset: CharacterPreset): Promise<CharacterPreset> {
    const res = await fetch('/api/presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(preset),
    })
    const data = await parseJson<{
      success?: boolean
      preset?: CharacterPreset
      error?: string
    }>(res)
    if (!data.success) throw new Error(data.error || 'Failed to save preset')
    return data.preset!
  }

  async updatePreset(name: string, preset: CharacterPreset): Promise<CharacterPreset> {
    const res = await fetch(`/api/presets/${encodeURIComponent(name)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(preset),
    })
    const data = await parseJson<{
      success?: boolean
      preset?: CharacterPreset
      error?: string
    }>(res)
    if (!data.success) throw new Error(data.error || 'Failed to update preset')
    return data.preset!
  }

  async deletePreset(name: string): Promise<void> {
    const res = await fetch(`/api/presets/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    })
    const data = await parseJson<{ success?: boolean; error?: string }>(res)
    if (!data.success) throw new Error(data.error || 'Failed to delete preset')
  }
}

export const presetsClient = new PresetsClient()
