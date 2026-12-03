import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { RunControl } from '@langchain/langgraph'
import type { Database } from 'better-sqlite3'
import type { CommandResult, Round, Stage, TestResult } from '../../shared/types'
import type { AgentRole, createAgents } from '../ai/agents'
import { createDelivery } from './delivery'
import { createEventStore } from '../projects/events'
import { createProjectStore, ProjectError } from '../projects/store'
import { createProposalStore } from '../projects/proposals'
import type { createRunner } from '../runtime/runner'
import { copyWorkspaceTemplate, requireWorkspacePath, requireWorkspaceRoot } from '../runtime/workspace'

export interface DevelopmentOptions {
  runner: ReturnType<typeof createRunner>
  agents: (context: { root: string; roundId: string; assertApproved: () => void; runner: ReturnType<typeof createRunner> }) => ReturnType<typeof createAgents>
  redact?: (value: string) => string
}
function snapshot(root: string) {
  const files: Record<string, string> = Object.create(null)
  function visit(directory: string) {
    const absolute = requireWorkspacePath(root, directory)
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || /^(?:node_modules|dist|\.git|\.env(?:\..*)?|.*\.sqlite(?:-.*)?)$/i.test(entry.name)) continue
      const path = directory + (directory === '/' ? '' : '/') + entry.name
      const full = requireWorkspacePath(root, path)
      if (entry.isDirectory()) visit(path)
      else if (entry.isFile()) {
        const stat = lstatSync(full)
        files[path.slice(1)] = stat.size <= 2 * 1024 * 1024 ?
          createHash('sha256').update(readFileSync(full)).digest('hex') : stat.size + ':' + stat.mtimeMs
      }
    }
  }
  visit('/')
  return files
}

export function createDevelopment(db: Database, options: DevelopmentOptions) {
  const events = createEventStore(db)
  const proposals = createProposalStore(db)
  const projects = createProjectStore(db)
  const { runner } = options
  const delivery = createDelivery(db, runner)
  const active = new Map<string, Promise<void>>()
  const controls = new Map<string, RunControl>()
  const stage = (id: string, value: Stage) => {
    db.prepare('UPDATE rounds SET stage = ? WHERE id = ?').run(value, id)
    events.appendEvent(id, 'stage_changed', { stage: value })
  }
  function status(id: string, role: AgentRole, task: string, value: string, message: string) {
    events.appendEvent(id, 'agent_status', { role, task, status: value, message })
  }
  async function execute(round: Round, control: RunControl) {
    const id = round.id
    const assertApproved = () => {
      proposals.assertApproved(id, round.proposalVersion)
      if (proposals.requireRound(id).runState !== 'active') throw new ProjectError('RUN_INACTIVE', '此轮次正在暂停。', 409)
    }
    const project = projects.getProject(round.projectId)!
    const plan = proposals.listProposals(id).find(p => p.version === round.proposalVersion)!.markdown
    const agents = options.agents({ root: project.root, roundId: id, assertApproved, runner })
    const stored = db.prepare<[string, number], { files: string }>(
      'SELECT files FROM development_baselines WHERE round_id = ? AND version = ?',
    ).get(id, round.proposalVersion)
    const before = stored ? JSON.parse(stored.files) as Record<string, string> : snapshot(project.root)
    if (!stored) db.prepare('INSERT INTO development_baselines (round_id, version, files) VALUES (?, ?, ?)')
      .run(id, round.proposalVersion, JSON.stringify(before))
    const issues: string[] = []
    let readyForAcceptance = false
    const note = (reason: string) => { issues.push(reason) }
    const recordTest = (test: Omit<TestResult, 'name'>) => delivery.recordTest(id, { name: '自动化测试', ...test })
    async function agent(role: AgentRole, label: string, instruction: string) {
      assertApproved()
      const taskId = randomUUID()
      status(id, role, label, 'running', label)
      try {
        const result = await agents[role].invoke({ taskId, instruction, control })
        assertApproved()
        const summary = options.redact?.(result.summary) ?? result.summary
        status(id, role, label, 'completed', summary.slice(0, 2000))
        return summary
      } catch (error) {
        status(id, role, label, 'blocked', '任务未能完成')
        throw error
      }
    }
    async function command(operation: 'install' | 'build' | 'test') {
      assertApproved()
      const result = await runner.runOperation(id, operation)
      events.appendEvent(id, 'command_finished', { runId: result.runId, operation, outcome: result.outcome,
        exitCode: result.exitCode, message: operation + '：' + result.outcome })
      assertApproved()
      return result
    }
    function output(result: CommandResult) {
      return stripVTControlCharacters(runner.getOutput(id, result.runId))
    }
    try {
      assertApproved()
      status(id, 'main', '开发协调', 'running', '主 Agent 正在协调开发和验证')
      if (round.stage !== 'testing') {
        stage(id, 'developing')
        recordTest({ status: 'not_run', reason: '尚未开始测试' })
        const root = requireWorkspaceRoot(project.root)
        if (readdirSync(root).length === 0) copyWorkspaceTemplate(root, assertApproved)
        else requireWorkspacePath(root, '/package-lock.json')
        const planPath = requireWorkspacePath(root, '/docs/approved-plan.md')
        mkdirSync(dirname(planPath), { recursive: true })
        writeFileSync(planPath, plan, 'utf8')
        const installed = runner.listResults(id).some(item => item.operation === 'install' && item.outcome === 'succeeded')
        if ((!installed || round.stage === 'planning') && (await command('install')).outcome !== 'succeeded') {
          recordTest({ status: 'not_run', reason: '依赖安装未成功' })
          note('依赖安装未成功，请查看命令记录。')
          return
        }
        await agent('development', '实现批准的方案', [
          'Implement the approved requirements below in the template. Use filesystem tools to make real changes.',
          'Use the existing npm scripts, SQLite and Fastify. Do not run commands yourself; the workbench will verify.',
          'Keep app.mjs exporting createApp, preserve /api/health, and keep the server compatible with server.mjs.',
          plan,
        ].join('\n'))
      }
      let repairAttempts = 0
      while (true) {
        stage(id, 'testing')
        const build = await command('build')
        const verification = build.outcome === 'succeeded' ? await command('test') : build
        const report = output(verification)
        const testsRan = verification.operation === 'test'
        const passed = testsRan && verification.outcome === 'succeeded' &&
          /^\s*Tests\s+[1-9]\d* passed\b/m.test(report)
        const skipped = testsRan && verification.outcome === 'succeeded' && /\b\d+ skipped\b/.test(report)
        if (!testsRan) recordTest({ status: 'not_run', reason: '构建未成功' })
        else {
          const status = verification.outcome === 'failed' ? 'failed' :
            verification.outcome !== 'succeeded' ? 'unknown' : passed ? 'passed' : skipped ? 'skipped' : 'unknown'
          recordTest({ status, runId: verification.runId,
            reason: status === 'unknown' ? '命令结果或测试报告未能确认' : undefined })
          if (passed && skipped) {
            delivery.recordTest(id, { name: '跳过的测试', status: 'skipped', runId: verification.runId })
          }
        }
        if (passed) {
          await agent('test', '核对测试证据', 'Review these actual npm test results against the approved plan. Do not run commands or claim unverified behavior.\n' + report.slice(-5500) + '\n' + plan)
          readyForAcceptance = true
          break
        }
        if (repairAttempts >= 2 || verification.outcome === 'unknown') {
          note(verification.outcome === 'unknown' ? '命令结果尚待核查。' : '已尝试修复 2 次，构建或测试仍未通过。')
          break
        }
        repairAttempts++
        await agent('development', '修复构建或测试问题 ' + repairAttempts,
          'Fix the cause of the verification failure within approved scope. Keep tests meaningful.\n' + report.slice(-5500) + '\n' + plan)
      }
    } catch (error) {
      if (!control.drainRequested && (!(error instanceof ProjectError) || error.code !== 'RUN_INACTIVE')) {
        note('开发或验证中断，请查看任务及命令记录。')
      }
    } finally {
      const after = snapshot(project.root)
      const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])]
        .filter(path => before[path] !== after[path]).sort()
      delivery.saveSummary(id, changed, issues)
      if (readyForAcceptance) {
        stage(id, 'awaiting_acceptance')
        status(id, 'main', '开发协调', 'completed', '开发和自动化测试已完成')
      }
      if (issues.length && proposals.requireRound(id).runState === 'active') {
        db.prepare("UPDATE rounds SET run_state = 'needs_user' WHERE id = ?").run(id)
        status(id, 'main', '开发协调', 'blocked', issues[0])
      }
      events.appendEvent(id, 'delivery_updated', { message: '交付记录已更新' })
    }
  }
  return {
    delivery,
    async startDevelopment(id: string) {
      const existing = active.get(id)
      if (existing) return existing
      const round = proposals.requireRound(id)
      proposals.assertApproved(id, round.proposalVersion)
      if (round.runState !== 'active' || !['planning', 'developing', 'testing'].includes(round.stage)) return
      const control = new RunControl()
      controls.set(id, control)
      const run = execute(round, control)
      active.set(id, run)
      try { await run } finally { active.delete(id); controls.delete(id) }
    },
    waitForIdle(id: string) { return active.get(id) ?? Promise.resolve() },
    isActive(id: string) { return active.has(id) },
    requestDrain(id: string) { controls.get(id)?.requestDrain('用户请求暂停') },
  }
}
