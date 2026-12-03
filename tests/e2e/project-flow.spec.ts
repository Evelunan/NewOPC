import { test, expect } from '@playwright/test'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildApi } from '../../src/server/api'
import { openDatabase } from '../../src/server/db'
import { createRunner } from '../../src/server/runtime/runner'

test('Windows 工作台完整流程、预览重启及下一轮', async ({ page, context }, testInfo) => {
  const temp = await mkdtemp(join(tmpdir(), 'opc-e2e-'))
  const root = join(temp, 'project')
  const nonempty = join(temp, 'occupied')
  await mkdir(root)
  await mkdir(nonempty)
  await writeFile(join(nonempty, 'keep.txt'), 'keep')
  const db = openDatabase(join(temp, 'workbench.sqlite'))
  const blocked = new Set<string>()
  const runner = createRunner(db)
  const invoke = async () => ({ summary: '确定性测试任务完成', artifactPaths: [] })
  const app = buildApi({ port: 0, db, webRoot: 'dist/web', pickFolder: async () => root,
    chatAgent: async (input, report) => {
      report('running')
      if (input.messages.length === 1 && !input.previousApproved) {
        report('waiting')
        return { reply: '笔记需要支持什么操作？' }
      }
      report('completed')
      return { reply: '请确认方案。', proposal: [
        '# 笔记', '', '## 主要功能', '- 新增和修改笔记', '- 删除不再需要的笔记',
        '', '## 验收条件', '- 重启应用后能打开已保存的笔记', '', '## 本次补充', input.messages.at(-1)?.text,
      ].join('\n') }
    },
    development: { runner, agents: ({ roundId }) => ({
      main: { invoke }, design: { invoke }, test: { invoke },
      development: { invoke: async ({ control }) => {
        if (!blocked.has(roundId)) {
          blocked.add(roundId)
          while (!control?.drainRequested) await new Promise(done => setTimeout(done, 40))
        }
        return invoke()
      } },
    }) },
  })
  try {
    const base = await app.listen({ host: '127.0.0.1', port: 0 })
    page.setDefaultTimeout(15000)
    page.setDefaultNavigationTimeout(20000)
    await page.setViewportSize({ width: 1440, height: 980 })
    await page.goto(base)
    await expect(page.getByText('还没有项目')).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('01-projects.png'), fullPage: true })
    await page.getByLabel('项目名称').fill('本地笔记')
    await page.getByLabel('项目文件夹').fill(nonempty)
    await page.getByLabel('你想做什么？').fill('本地可保存的笔记')
    await page.getByRole('button', { name: '创建项目' }).click()
    await expect(page.getByRole('alert')).toContainText('空文件夹')
    expect(await readFile(join(nonempty, 'keep.txt'), 'utf8')).toBe('keep')
    await page.getByRole('button', { name: '选择文件夹' }).click()
    await expect(page.getByLabel('项目文件夹')).toHaveValue(root)
    await page.getByRole('button', { name: '创建项目' }).click()

    async function send(text: string) {
      await page.getByLabel('发送消息').fill(text)
      await page.getByRole('button', { name: '发送', exact: true }).click()
    }
    await send('保存本地笔记')
    await expect(page.getByText('笔记需要支持什么操作？')).toBeVisible()
    const tasks = page.getByRole('region', { name: '任务进度' })
    await expect(tasks.getByRole('listitem').filter({ hasText: '主 Agent' })).toContainText('等待补充')
    await expect(tasks.getByRole('listitem').filter({ hasText: '设计 Agent' })).toContainText('等待补充')
    await send('可以新增和修改')
    await expect(page.getByRole('button', { name: '批准第 1 版方案' })).toBeVisible()
    await send('也可以删除')
    const approve = page.getByRole('button', { name: '批准第 2 版方案' })
    await expect(approve).toBeVisible()
    await expect(page.getByRole('button', { name: '批准第 1 版方案' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '笔记', exact: true })).toBeVisible()
    await expect(page.getByRole('list', { name: '项目阶段' }).getByText('确认方案')).toHaveAttribute('aria-current', 'step')
    await page.screenshot({ path: testInfo.outputPath('02-approval.png'), fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    const view = page.getByRole('group', { name: '工作台视图' })
    await expect(view.getByRole('button', { name: '对话' })).toHaveAttribute('aria-pressed', 'true')
    await expect(approve).toBeHidden()
    const showProposal = page.getByRole('button', { name: '查看待批准方案' })
    await showProposal.focus()
    await showProposal.press('Enter')
    await expect(approve).toBeVisible()
    await expect(view.getByRole('button', { name: '成果' })).toHaveAttribute('aria-pressed', 'true')
    await expect(view.getByRole('button', { name: '成果' })).toBeFocused()
    await view.getByRole('button', { name: '进度' }).click()
    await expect(tasks).toBeVisible()
    await view.getByRole('button', { name: '成果' }).click()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    await page.screenshot({ path: testInfo.outputPath('03-mobile-approval.png'), fullPage: true })
    await page.setViewportSize({ width: 1440, height: 980 })
    expect(await readdir(root)).toEqual([])
    await approve.click()
    await expect(page.getByText('实现批准的方案', { exact: true }).first()).toBeVisible({ timeout: 90000 })
    await page.setViewportSize({ width: 390, height: 844 })
    await view.getByRole('button', { name: '对话' }).click()
    const pause = page.getByRole('button', { name: '暂停', exact: true })
    await pause.focus()
    await pause.press('Enter')
    await expect(page.getByRole('status')).toHaveText('已暂停')
    const resume = page.getByRole('button', { name: '继续', exact: true })
    await expect(resume).toBeFocused()
    await resume.press('Enter')
    await page.setViewportSize({ width: 1440, height: 980 })
    await expect(page.getByText('通过', { exact: true })).toBeVisible({ timeout: 90000 })
    await page.getByRole('button', { name: '启动预览' }).click()
    const link = page.getByRole('link', { name: '打开预览' })
    await expect(link).toBeVisible({ timeout: 20000 })
    await page.screenshot({ path: testInfo.outputPath('04-delivery.png'), fullPage: true })
    const preview = await context.newPage()
    await preview.goto((await link.getAttribute('href'))!)
    await preview.getByLabel('标题').fill('重启后可见')
    await preview.getByLabel('内容').fill('写入 SQLite')
    await preview.getByRole('button', { name: '添加笔记' }).click()
    await expect(preview.getByRole('heading', { name: '重启后可见' })).toBeVisible()
    await page.getByRole('button', { name: '关闭预览' }).click()
    await expect(link).toHaveCount(0)
    await page.getByRole('button', { name: '启动预览' }).click()
    await expect(link).toBeVisible({ timeout: 20000 })
    await preview.goto((await link.getAttribute('href'))!)
    await expect(preview.getByRole('heading', { name: '重启后可见' })).toBeVisible()
    await preview.close()
    await page.getByRole('button', { name: '确认本轮验收' }).click()
    await page.getByLabel('下一轮想法').fill('给笔记加标签')
    await page.getByRole('button', { name: '开启下一轮' }).click()
    await expect(page.getByRole('link', { name: '第 2 轮' })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('button', { name: /批准第/ })).toHaveCount(0)
    await page.getByRole('link', { name: '第 1 轮' }).click()
    await expect(page.getByRole('heading', { name: '本机预览' })).toBeVisible()
    await page.getByText('查看本轮方案', { exact: true }).click()
    await expect(page.getByRole('heading', { name: '第 2 版方案' })).toBeVisible()
    await expect(page.getByText('通过', { exact: true })).toBeVisible()
  } finally {
    await page.close()
    await app.close()
    db.close()
    await rm(temp, { recursive: true, force: true })
  }
})
