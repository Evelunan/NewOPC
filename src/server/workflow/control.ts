import type { Database } from 'better-sqlite3'
import type { RunState } from '../../shared/types'
import { createProposalStore } from '../projects/proposals'
import { createProjectStore, ProjectError } from '../projects/store'
import { createEventStore } from '../projects/events'
import type { createWorkflow } from './approval'
import type { createDevelopment } from './tasks'
import type { createRunner } from '../runtime/runner'
import { requireWorkspacePath } from '../runtime/workspace'
import { existsSync } from 'node:fs'

type Dependencies = {
  runner: ReturnType<typeof createRunner>
  workflow: ReturnType<typeof createWorkflow>
  development: ReturnType<typeof createDevelopment>
  revise: (id: string, text: string) => Promise<unknown>
}

function processExists(pid: number) {
  try { process.kill(pid, 0); return true } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

export function createControl(db: Database, deps: Dependencies) {
  const { runner, development } = deps
  const rounds = createProposalStore(db)
  const projects = createProjectStore(db)
  const events = createEventStore(db)
  const pauses = new Map<string, Promise<void>>()
  const corrections = new Map<string, Promise<unknown>>()
  function state(id: string, value: RunState, message: string) {
    db.prepare('UPDATE rounds SET run_state = ? WHERE id = ?').run(value, id)
    events.appendEvent(id, 'run_state_changed', { state: value, message })
  }
  function requestPause(id: string) {
    const round = rounds.requireRound(id)
    const existing = pauses.get(id)
    if (existing) return existing
    if (round.runState === 'paused' || round.stage === 'complete') return Promise.resolve()
    state(id, 'pausing', '正在等待当前任务到达安全暂停点')
    development.requestDrain(id)
    const process = Promise.all(runner.runningIds(id).map(runId => runner.stopOperation(runId)))
      .then(() => development.waitForIdle(id))
      .then(() => state(id, 'paused', '本轮已暂停'))
      .catch(() => {
        state(id, 'needs_user', '无法确认任务或进程已经停止，请核查运行记录。')
        throw new ProjectError('PAUSE_INCOMPLETE', '无法确认进程已停止，请检查本机进程。', 409)
      }).finally(() => { pauses.delete(id) })
    pauses.set(id, process)
    return process
  }
  function start(id: string) {
    void development.startDevelopment(id).catch(() => state(id, 'needs_user', '开发无法继续，请检查项目目录。'))
  }
  function assertNoOrphans(id: string) {
    const previous = db.prepare<[string], { pid: number }>(
      "SELECT pid FROM command_runs WHERE round_id = ? AND outcome = 'unknown' AND ended_at IS NULL AND pid IS NOT NULL",
    ).all(id)
    if (previous.some(run => processExists(run.pid))) {
      throw new ProjectError('PROCESS_UNVERIFIED', '检测到一个可能仍在运行的旧进程。请核查并停止后重试。', 409)
    }
  }
  return {
    requestPause,
    start,
    async resumePaused(id: string) {
      const round = rounds.requireRound(id)
      if (round.runState === 'pausing') throw new ProjectError('PAUSE_IN_PROGRESS', '正在暂停，请稍后再继续。', 409)
      if (round.runState === 'active' || round.stage === 'complete') return round
      assertNoOrphans(id)
      if (round.approvedVersion !== null) {
        const root = projects.getProject(round.projectId)!.root
        requireWorkspacePath(root, '/')
        if (round.stage === 'testing' && !existsSync(requireWorkspacePath(root, '/package-lock.json'))) {
          throw new ProjectError('WORKSPACE_INVALID', '项目锁文件缺失，请检查项目目录。', 409)
        }
      }
      state(id, 'active', '已恢复当前轮次')
      start(id)
      return rounds.requireRound(id)
    },
    submitCorrection(id: string, text: string) {
      const round = rounds.requireRound(id)
      if (round.stage === 'complete') throw new ProjectError('WRONG_STAGE', '此轮次已完成，请开启新一轮。', 409)
      const inProgress = corrections.get(id)
      if (inProgress) return inProgress
      events.appendEvent(id, 'correction_requested', { message: '已记录修正要求，当前方案需要重新确认。', text })
      const request = (async () => {
        await requestPause(id)
        assertNoOrphans(id)
        await deps.workflow.reopenDesign(id)
        state(id, 'active', '正在将修正纳入方案')
        return deps.revise(id, text)
      })().finally(() => { corrections.delete(id) })
      corrections.set(id, request)
      return request
    },
    async reconcileAtStartup() {
      const interrupted = db.prepare<[], { id: string }>(`
        SELECT id FROM v1_rounds WHERE run_state = 'pausing' OR
          (stage IN ('planning', 'developing', 'testing') AND run_state = 'active') OR id IN (
            SELECT round_id FROM command_runs WHERE ended_at IS NULL AND operation <> 'preview'
          )
      `).all()
      for (const { id } of interrupted) {
        state(id, 'needs_user', '上次运行中断。请核查项目和命令结果后继续。')
        events.appendEvent(id, 'run_reconciled', { message: '未结束命令的结果为待核查。' })
      }
    },
  }
}
