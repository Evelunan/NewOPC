import { mkdtemp, mkdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openDatabase } from '../db'
import { createProjectStore } from '../projects/store'
import { createProposalStore } from '../projects/proposals'
import { createRunner } from './runner'
import { requireWorkspacePath } from './workspace'

let temp: string
let root: string
let id: string
let db: ReturnType<typeof openDatabase>

beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), 'opc-runner-'))
  root = join(temp, 'workspace')
  await mkdir(root)
  db = openDatabase(join(temp, 'db.sqlite'))
  id = (await createProjectStore(db).createProject({ root, name: 'Notes', idea: 'Record notes' })).round.id
})
afterEach(async () => {
  db.close()
  await rm(temp, { recursive: true, force: true })
})

function approve() {
  const proposals = createProposalStore(db)
  const proposal = proposals.saveProposal(id, 'Test plan')
  proposals.approveProposal(id, proposal.version)
}

it('拒绝任意命令和未批准的测试', async () => {
  const runner = createRunner(db)
  await expect(runner.runOperation(id, 'anything')).rejects.toMatchObject({ code: 'OPERATION_NOT_ALLOWED' })
  await expect(runner.runOperation(id, 'test')).rejects.toMatchObject({ code: 'APPROVAL_REQUIRED' })
})

it('拒绝绑定目录已变成目录联接点', async () => {
  approve()
  const outside = join(temp, 'outside')
  await rename(root, outside)
  await symlink(outside, root, 'junction')
  await expect(createRunner(db).runOperation(id, 'test')).rejects.toMatchObject({ code: 'WORKSPACE_INVALID' })
})

it('拒绝虚拟项目路径中的符号链接、目录联接点和 Windows 特殊路径', async () => {
  approve()
  const outside = join(temp, 'outside')
  await mkdir(outside)
  await writeFile(join(outside, 'external.txt'), 'outside')
  await symlink(outside, join(root, 'jump'), 'junction')
  for (const path of ['/jump/external.txt', '/..', '/C:/Windows', '/safe.txt:stream', '/NUL']) {
    expect(() => requireWorkspacePath(root, path)).toThrow()
  }
  expect(await readFile(join(outside, 'external.txt'), 'utf8')).toBe('outside')
})

it('在固定工作目录执行受控操作，凭据不进入子进程，输出有界', async () => {
  approve()
  const script = join(temp, 'npm-fixture.cjs')
  await writeFile(script, [
    "if (process.argv.at(-1) !== 'test' || process.env.API_KEY) process.exit(4)",
    "require('fs').writeFileSync('ran.txt', process.cwd())",
    "process.stdout.write('x'.repeat(300000))",
  ].join('\n'))
  const runner = createRunner(db, { npmCli: script, env: { ...process.env, API_KEY: 'fixture-only' } })
  const result = await runner.runOperation(id, 'test')
  expect(result).toMatchObject({ outcome: 'succeeded', exitCode: 0 })
  expect(await realpath(await readFile(join(root, 'ran.txt'), 'utf8'))).toBe(await realpath(root))
  expect(runner.getOutput(id, result.runId).length).toBeLessThan(70000)
  expect(runner.listResults(id)).toEqual([result])
})

it('npm 脚本从 PATH 使用工作台的 Node，命令输出保留正文和运行时版本', async () => {
  approve()
  const script = join(temp, 'npm-fixture.cjs')
  await writeFile(script, [
    "const bin = process.env[Object.keys(process.env).find(key => key.toLowerCase() === 'path')].split(require('path').delimiter)[0]",
    "if (bin !== require('path').dirname(process.execPath)) process.exit(5)",
    "const node = require('child_process').execFileSync('node', ['--version'], { encoding: 'utf8' }).trim()",
    "if (node !== process.version) process.exit(6)",
    "process.stdout.write('\\x1b[31m测试日志\\x1b[0m')",
  ].join('\n'))
  const runner = createRunner(db, { npmCli: script, env: { ...process.env, PATH: temp } })
  const result = await runner.runOperation(id, 'test')
  expect(result).toMatchObject({ outcome: 'succeeded', exitCode: 0 })
  expect(runner.getOutput(id, result.runId)).toBe('Node.js ' + process.version + '\n\n测试日志')

  db.prepare('UPDATE command_runs SET output = ? WHERE id = ?').run('\u001b[31m历史日志\u001b[0m', result.runId)
  expect(runner.getOutput(id, result.runId)).toBe('历史日志')
})

it('超时后终止运行中的子进程树', async () => {
  approve()
  const script = join(temp, 'npm-fixture.cjs')
  await writeFile(script, [
    "const child = require('child_process').spawn(process.execPath, ['-e','setInterval(() => {}, 100)'], {stdio:'ignore'})",
    "require('fs').writeFileSync('child.pid', String(child.pid))",
    "setInterval(() => {}, 100)",
  ].join('\n'))
  const result = await createRunner(db, { npmCli: script, timeoutMs: 1500 }).runOperation(id, 'test')
  expect(result.outcome).toBe('timed_out')
  const pid = Number(await readFile(join(root, 'child.pid'), 'utf8'))
  await expect.poll(() => {
    try { process.kill(pid, 0); return true } catch { return false }
  }).toBe(false)
}, 8000)

it('主动停止时把未核查的运行记为 unknown', async () => {
  approve()
  const script = join(temp, 'npm-fixture.cjs')
  await writeFile(script, 'setInterval(() => {}, 200)')
  const runner = createRunner(db, { npmCli: script })
  const operation = runner.runOperation(id, 'test')
  const active = runner.runningIds(id)[0]
  expect(active).toBeDefined()
  await runner.stopOperation(active)
  expect((await operation).outcome).toBe('unknown')
})
