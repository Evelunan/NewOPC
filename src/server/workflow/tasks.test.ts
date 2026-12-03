import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openDatabase } from '../db'
import { createProjectStore } from '../projects/store'
import { createWorkflow } from './approval'
import { createRunner } from '../runtime/runner'
import { createDevelopment } from './tasks'

it.each([false, true])('工作台从真实命令生成交付记录，安装失败 = %s', async fail => {
  const temp = await mkdtemp(join(tmpdir(), 'opc-tasks-'))
  const root = join(temp, 'workspace')
  await mkdir(root)
  const program = join(temp, 'fixture.cjs')
  await writeFile(program, fail ? 'process.exit(2)' : "console.log('Tests  1 passed (1)')")
  const db = openDatabase(join(temp, 'db.sqlite'))
  try {
    const projects = createProjectStore(db)
    const id = (await projects.createProject({ root, name: 'Notes', idea: 'Keep notes' })).round.id
    const workflow = createWorkflow(db)
    const runner = createRunner(db, { npmCli: program })
    const invoke = async () => ({ summary: 'Handled', artifactPaths: [] })
    const work = createDevelopment(db, { runner, agents: () => ({
      main: { invoke }, design: { invoke }, test: { invoke },
      development: { invoke: async () => {
        await writeFile(join(root, 'extra.txt'), 'changed')
        return invoke()
      } },
    }) })
    const proposal = await workflow.submitProposal(id, '# Notes')
    await expect(work.startDevelopment(id)).rejects.toMatchObject({ code: 'APPROVAL_REQUIRED' })
    expect(await readdir(root)).toEqual([])
    await workflow.resumeRound(id, { kind: 'approve', version: proposal.version })
    await work.startDevelopment(id)
    const result = work.delivery.getDelivery(id)
    expect(result.tests[0]?.status).toBe(fail ? 'not_run' : 'passed')
    expect(result.commands.map(command => command.exitCode)).toEqual(fail ? [2] : [0, 0, 0])
    expect(result.changedFiles).toContain('docs/approved-plan.md')
    expect(result.changedFiles.includes('extra.txt')).toBe(!fail)
    expect(result.previewReady).toBe(false)
    expect(projects.getRound(id)?.stage).toBe(fail ? 'developing' : 'awaiting_acceptance')
    expect(projects.getRound(id)?.runState).toBe(fail ? 'needs_user' : 'active')
  } finally { db.close(); await rm(temp, { recursive: true, force: true }) }
})

it('相同失败最多尝试修复两次，保留失败证据', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'opc-repair-'))
  const root = join(temp, 'workspace')
  await mkdir(root)
  const program = join(temp, 'fixture.cjs')
  await writeFile(program, "if (process.argv.at(-1) === 'test') { console.log('Tests  1 failed (1)'); process.exit(1) }")
  const db = openDatabase(':memory:')
  try {
    const id = (await createProjectStore(db).createProject({ root, name: 'Notes', idea: 'Keep notes' })).round.id
    const workflow = createWorkflow(db)
    const proposal = await workflow.submitProposal(id, '# Notes')
    await workflow.resumeRound(id, { kind: 'approve', version: proposal.version })
    const runner = createRunner(db, { npmCli: program })
    let edits = 0
    const invoke = async () => ({ summary: 'Handled', artifactPaths: [] })
    const work = createDevelopment(db, { runner, agents: () => ({
      main: { invoke }, design: { invoke }, test: { invoke },
      development: { invoke: async () => { edits++; return invoke() } },
    }) })
    await work.startDevelopment(id)
    expect(edits).toBe(3)
    const report = work.delivery.getDelivery(id)
    expect(report.tests[0]?.status).toBe('failed')
    expect(report.commands.filter(run => run.operation === 'test')).toHaveLength(3)
    expect(report.knownIssues.join(' ')).toMatch(/2/)
  } finally { db.close(); await rm(temp, { recursive: true, force: true }) }
})
