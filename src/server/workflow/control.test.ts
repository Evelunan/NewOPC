import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createControl } from './control'
import { openDatabase } from '../db'
import { createProjectStore } from '../projects/store'
import { createWorkflow } from './approval'
import { createRunner } from '../runtime/runner'
import { createDevelopment } from './tasks'

function barrier() {
  let resolve!: () => void
  const promise = new Promise<void>(complete => { resolve = complete })
  return { promise, resolve }
}

async function fixture(run: (context: {
  id: string; projects: ReturnType<typeof createProjectStore>; runner: ReturnType<typeof createRunner>;
  development: ReturnType<typeof createDevelopment>; control: ReturnType<typeof createControl>; db: ReturnType<typeof openDatabase>;
  started: Promise<void>; release: () => void;
  program: string;
}) => Promise<void>) {
  const temp = await mkdtemp(join(tmpdir(), 'opc-control-'))
  const root = join(temp, 'workspace')
  await mkdir(root)
  const program = join(temp, 'fixture.cjs')
  await writeFile(program, "console.log('Tests  1 passed (1)')")
  const db = openDatabase(join(temp, 'db.sqlite'))
  const projects = createProjectStore(db)
  const { round } = await projects.createProject({ root, name: 'Notes', idea: 'Keep notes' })
  const workflow = createWorkflow(db)
  await workflow.submitProposal(round.id, '# Notes')
  await workflow.resumeRound(round.id, { kind: 'approve', version: 1 })
  const runner = createRunner(db, { npmCli: program })
  const started = barrier()
  const pending = barrier()
  const invoke = async () => ({ summary: 'Done', artifactPaths: [] })
  const development = createDevelopment(db, { runner, agents: () => ({
    main: { invoke }, design: { invoke }, test: { invoke },
    development: { invoke: async () => { started.resolve(); await pending.promise; return invoke() } },
  }) })
  const control = createControl(db, { runner, development, workflow,
    revise: async (id, text) => { await workflow.submitProposal(id, '# ' + text) } })
  try {
    await run({ id: round.id, projects, runner, development, control, db, program, started: started.promise, release: pending.resolve })
  } finally {
    pending.resolve()
    await development.waitForIdle(round.id)
    db.close()
    await rm(temp, { recursive: true, force: true })
  }
}

it('Agent 到达安全边界后才显示暂停，范围修正撤销批准', async () => {
  await fixture(async ({ id, development, control, projects, started, release }) => {
    void development.startDevelopment(id)
    await started
    const pausing = control.requestPause(id)
    expect(projects.getRound(id)?.runState).toBe('pausing')
    release()
    await pausing
    expect(projects.getRound(id)?.runState).toBe('paused')
    await control.submitCorrection(id, 'Add tags')
    expect(projects.getRound(id)).toMatchObject({ stage: 'awaiting_approval', approvedVersion: null, proposalVersion: 2 })
  })
})

it('重启后把未结束命令标为待核查并保留轮次线程', async () => {
  await fixture(async ({ id, projects, runner, control, db }) => {
    const before = projects.getRound(id)
    db.prepare("INSERT INTO command_runs (id, round_id, operation, started_at, outcome) VALUES ('pending', ?, 'test', ?, 'unknown')")
      .run(id, new Date().toISOString())
    await control.reconcileAtStartup()
    expect(runner.listResults(id)[0]).toMatchObject({ outcome: 'unknown', exitCode: null })
    expect(projects.getRound(id)).toMatchObject({ runState: 'needs_user', threadId: before?.threadId })
  })
})

it('暂停时停止正在运行的命令，并将其记录为待核查', async () => {
  await fixture(async ({ id, control, runner, projects, program }) => {
    await writeFile(program, 'setInterval(() => {}, 100)')
    const command = runner.runOperation(id, 'test')
    const pause = control.requestPause(id)
    expect(projects.getRound(id)?.runState).toBe('pausing')
    await pause
    expect((await command).outcome).toBe('unknown')
    expect(runner.runningIds(id)).toEqual([])
    expect(projects.getRound(id)?.runState).toBe('paused')
  })
})
