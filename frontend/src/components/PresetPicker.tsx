import { useCallback, useEffect, useRef, useState } from 'react'
import { presetsClient } from '../api/presetsClient'
import type { CharacterPreset, LiveHerPresetFields, PresetSummary } from '../types/characterPreset'

interface PresetPickerProps {
  onLoad: (preset: CharacterPreset) => void
  getCurrentSettings: () => LiveHerPresetFields
  /** 작업 공간 (캐릭터+스팟) 으로부터 파생되는 추천 프리셋 이름. */
  preferredPresetName?: string
  /** preferredPresetName 이 바뀔 때 일치하는 프리셋이 있으면 자동 로드. */
  autoLoadOnPreferredChange?: boolean
}

export default function PresetPicker({
  onLoad,
  getCurrentSettings,
  preferredPresetName,
  autoLoadOnPreferredChange = false,
}: PresetPickerProps) {
  const [presets, setPresets] = useState<PresetSummary[]>([])
  const [selected, setSelected] = useState('')
  const [saveName, setSaveName] = useState('')
  const [showSave, setShowSave] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [lastLoadedPresetName, setLastLoadedPresetName] = useState<string | null>(
    null,
  )
  const lastAutoLoadedPreferred = useRef<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const list = await presetsClient.listPresets()
      setPresets(list)
    } catch {
      /* ignore */
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // auto-comfy PresetPicker 와 같은 로직: preferredPresetName 이 바뀌면
  // 드롭다운 선택을 동기화하고, autoLoadOnPreferredChange 면 자동 로드한다.
  useEffect(() => {
    const p = (preferredPresetName ?? '').trim()
    if (!p) return

    setSelected(p)

    if (!autoLoadOnPreferredChange) return
    if (lastAutoLoadedPreferred.current === p) return
    lastAutoLoadedPreferred.current = p

    let cancelled = false
    void (async () => {
      try {
        const preset = await presetsClient.getPreset(p)
        if (cancelled) return
        onLoad(preset)
        setLastLoadedPresetName(p)
        setMessage(`"${p}" 자동 로드`)
        setTimeout(() => setMessage(null), 2000)
      } catch {
        // 일치 프리셋이 없으면 조용히 무시 (auto-comfy 와 같은 동작).
      }
    })()
    return () => {
      cancelled = true
    }
  }, [preferredPresetName, autoLoadOnPreferredChange, onLoad])

  async function handleLoad() {
    if (!selected) return
    setBusy(true)
    setMessage(null)
    try {
      const preset = await presetsClient.getPreset(selected)
      onLoad(preset)
      setLastLoadedPresetName(selected)
      setMessage(`"${selected}" 불러옴`)
      setTimeout(() => setMessage(null), 2000)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '불러오기 실패')
    } finally {
      setBusy(false)
    }
  }

  async function handleSave() {
    const name = saveName.trim()
    if (!name) return
    setBusy(true)
    setMessage(null)
    try {
      const settings = getCurrentSettings()
      const existing = presets.find((p) => p.name === name)
      if (existing) {
        await presetsClient.updatePreset(name, {
          ...settings,
          name,
        })
      } else {
        await presetsClient.savePreset({ ...settings, name })
      }
      setMessage(`"${name}" 저장 완료`)
      setSaveName('')
      setShowSave(false)
      await refresh()
      setTimeout(() => setMessage(null), 2000)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '저장 실패')
    } finally {
      setBusy(false)
    }
  }

  async function handleOverwriteLoaded() {
    if (!lastLoadedPresetName) return
    setBusy(true)
    setMessage(null)
    try {
      const settings = getCurrentSettings()
      await presetsClient.updatePreset(lastLoadedPresetName, {
        ...settings,
        name: lastLoadedPresetName,
      })
      setMessage(`"${lastLoadedPresetName}" 업데이트됨`)
      await refresh()
      setTimeout(() => setMessage(null), 2000)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '업데이트 실패')
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete() {
    if (!selected) return
    if (!confirm(`프리셋 "${selected}"을(를) 삭제하시겠습니까?`)) return
    setBusy(true)
    setMessage(null)
    try {
      await presetsClient.deletePreset(selected)
      if (selected === lastLoadedPresetName) setLastLoadedPresetName(null)
      setSelected('')
      await refresh()
      setMessage('삭제 완료')
      setTimeout(() => setMessage(null), 2000)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '삭제 실패')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="preset-picker">
      <div className="preset-picker-row">
        <select
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
          className="preset-picker-select"
          disabled={busy}
        >
          <option value="">-- 프리셋 선택 --</option>
          {presets.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void handleLoad()}
          disabled={busy || !selected}
          className="preset-btn preset-btn-load"
        >
          불러오기
        </button>
        <button
          type="button"
          onClick={() => void handleDelete()}
          disabled={busy || !selected}
          className="preset-btn preset-btn-delete"
        >
          삭제
        </button>
        <button
          type="button"
          onClick={() => void handleOverwriteLoaded()}
          disabled={busy || !lastLoadedPresetName}
          className="preset-btn preset-btn-overwrite"
          title={
            lastLoadedPresetName
              ? `"${lastLoadedPresetName}"에 덮어씁니다`
              : '먼저 프리셋을 불러오세요'
          }
        >
          불러온 프리셋에 저장
        </button>
        <button
          type="button"
          onClick={() => setShowSave(!showSave)}
          className="preset-btn preset-btn-save-toggle"
          disabled={busy}
        >
          {showSave ? '취소' : '새 이름으로 저장'}
        </button>
      </div>
      {showSave && (
        <div className="preset-picker-save-row">
          <input
            type="text"
            placeholder="새 프리셋 이름"
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            disabled={busy}
            className="preset-save-input"
          />
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={busy || !saveName.trim()}
            className="preset-btn preset-btn-confirm"
          >
            저장
          </button>
        </div>
      )}
      {message && <div className="preset-message">{message}</div>}
    </div>
  )
}
