import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { ProjectError, resolveDirectory } from '../projects/store'

const exec = promisify(execFile)
const pickerScript = `
  $ErrorActionPreference = 'Stop'
  Add-Type -AssemblyName System.Windows.Forms
  $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
  $dialog.Description = 'Select an empty project folder'
  try {
    if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
      [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dialog.SelectedPath))
    }
  } finally {
    $dialog.Dispose()
  }
`

export type FolderPicker = () => Promise<string | null>

export const pickWindowsFolder: FolderPicker = async () => {
  if (process.platform !== 'win32') {
    throw new ProjectError('FOLDER_PICKER_UNAVAILABLE', '请手动输入文件夹的绝对路径。', 501)
  }
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
  try {
    const command = Buffer.from(pickerScript, 'utf16le').toString('base64')
    const { stdout } = await exec(join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoLogo', '-NoProfile', '-STA', '-EncodedCommand', command], {
        windowsHide: true,
        timeout: 5 * 60 * 1000,
        env: { SystemRoot: systemRoot, USERPROFILE: process.env.USERPROFILE, TEMP: process.env.TEMP },
      })
    const output = stdout.trim()
    return output ? await resolveDirectory(Buffer.from(output, 'base64').toString('utf8')) : null
  } catch {
    throw new ProjectError('FOLDER_PICKER_FAILED', '无法打开文件夹选择器。请重试或手动输入路径。', 503)
  }
}
