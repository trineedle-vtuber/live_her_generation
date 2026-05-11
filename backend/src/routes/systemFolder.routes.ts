import { exec } from 'child_process'
import { existsSync, statSync } from 'fs'
import path from 'path'
import { promisify } from 'util'
import { Router } from 'express'

const execAsync = promisify(exec)

export const systemFolderRouter = Router()

/**
 * Windows 전용: 시스템 폴더 선택 대화상자 (auto-comfy seedance utilityRoutes와 동일 패턴).
 * POST /api/system/pick-folder
 */
systemFolderRouter.post('/pick-folder', async (_req, res) => {
  try {
    if (process.platform !== 'win32') {
      res.status(400).json({
        success: false,
        error:
          '폴더 선택 API는 Windows에서만 동작합니다. 경로를 직접 입력하거나 다른 OS용 클라이언트를 사용하세요.',
      })
      return
    }

    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$dialog = New-Object System.Windows.Forms.OpenFileDialog',
      "$dialog.Title = 'Select folder'",
      "$dialog.Filter = 'Folder selector|*.folder'",
      '$dialog.CheckFileExists = $false',
      '$dialog.CheckPathExists = $true',
      '$dialog.ValidateNames = $false',
      "$dialog.FileName = 'Select this folder'",
      'if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {',
      '  $selected = [System.IO.Path]::GetDirectoryName($dialog.FileName)',
      '  if (-not $selected) { $selected = $dialog.InitialDirectory }',
      '  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      '  $bytes = [System.Text.Encoding]::UTF8.GetBytes($selected)',
      '  Write-Output ([Convert]::ToBase64String($bytes))',
      '}',
    ].join('; ')

    const encodedCommand = Buffer.from(psScript, 'utf16le').toString('base64')
    const cmd = `powershell.exe -NoProfile -STA -EncodedCommand ${encodedCommand}`
    const result = await execAsync(cmd, {
      windowsHide: false,
      maxBuffer: 1024 * 1024,
    })

    const encodedPath = (result.stdout || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0)
    const selectedPath = encodedPath
      ? Buffer.from(encodedPath, 'base64').toString('utf8')
      : ''

    if (!selectedPath) {
      res.json({
        success: false,
        cancelled: true,
        error: '폴더 선택이 취소되었습니다.',
      })
      return
    }

    res.json({ success: true, path: selectedPath })
  } catch (e: unknown) {
    const err = e as { stderr?: string; message?: string }
    const stderr = String(err.stderr ?? '').trim()
    res.status(500).json({
      success: false,
      error: '폴더 선택에 실패했습니다.',
      detail: stderr || err.message,
    })
  }
})

/**
 * Windows: explorer로 폴더 열기.
 * POST /api/system/open-folder { path }
 */
systemFolderRouter.post('/open-folder', async (req, res) => {
  try {
    if (process.platform !== 'win32') {
      res.status(400).json({
        success: false,
        error: '탐색기 열기는 Windows에서만 지원됩니다.',
      })
      return
    }

    const folderPath = String(req.body?.path ?? '').trim()
    if (!folderPath) {
      res.status(400).json({ success: false, error: 'path가 필요합니다.' })
      return
    }

    const resolvedPath = path.resolve(folderPath)
    if (!existsSync(resolvedPath) || !statSync(resolvedPath).isDirectory()) {
      res.status(404).json({
        success: false,
        error: '폴더가 없거나 디렉터리가 아닙니다.',
      })
      return
    }

    const escapedPath = resolvedPath.replace(/"/g, '""')
    await execAsync(`explorer.exe "${escapedPath}"`)
    res.json({ success: true, path: resolvedPath })
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    res.status(500).json({ success: false, error: msg })
  }
})
