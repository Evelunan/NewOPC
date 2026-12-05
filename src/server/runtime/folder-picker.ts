import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { ProjectError, resolveDirectory } from '../projects/store'

const exec = promisify(execFile)
const pickerScript = `
  $ErrorActionPreference = 'Stop'
  Add-Type -AssemblyName System.Windows.Forms
  $owner = New-Object System.Windows.Forms.Form
  $owner.Text = 'Local AI Workbench'
  $owner.StartPosition = 'CenterScreen'
  $owner.TopMost = $true
  $owner.ShowInTaskbar = $true
  $owner.Width = 360
  $owner.Height = 100
  $label = New-Object System.Windows.Forms.Label
  $label.Text = '请在打开的窗口中选择空项目文件夹'
  $label.AutoSize = $true
  $label.Left = 18
  $label.Top = 20
  $owner.Controls.Add($label)
  $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
  $dialog.Description = '选择空项目文件夹'
  try {
    $owner.Show()
    $owner.Activate()
    if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
      [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dialog.SelectedPath))
    }
  } finally {
    $dialog.Dispose()
    $owner.Dispose()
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
