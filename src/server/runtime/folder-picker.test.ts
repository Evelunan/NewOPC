import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('显示可见的置顶父窗口并将文件夹选择器附着到该窗口', () => {
  const source = readFileSync(new URL('./folder-picker.ts', import.meta.url), 'utf8')
  expect(source).toContain('$owner.Show()')
  expect(source).toContain('$owner.Activate()')
  expect(source).toContain('$dialog.ShowDialog($owner)')
})
