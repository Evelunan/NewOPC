import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { delimiter, dirname, join } from 'node:path'
import { promisify, stripVTControlCharacters } from 'node:util'
import type { Database } from 'better-sqlite3'
import type { CommandResult, CommandStatus, Operation } from '../../shared/types'
import { ProjectError, createProjectStore } from '../projects/store'
import { createProposalStore } from '../projects/proposals'
import { requireWorkspaceRoot } from './workspace'

export const operations = ['install', 'build', 'test', 'preview'] as const
const argumentsFor: Record<Operation, string[]> = {
  install: ['ci', '--no-audit', '--no-fund'], build: ['run', 'build'], test: ['test'], preview: ['run', 'preview'],
}
const envAllowlist = new Set(['systemroot', 'windir', 'comspec', 'pathext', 'temp', 'tmp',
  'userprofile', 'appdata', 'localappdata', 'systemdrive', 'home'])
const outputLimit = 60 * 1024
const exec = promisify(execFile)

function childEnvironment(env: NodeJS.ProcessEnv, port?: number, token?: string): NodeJS.ProcessEnv {
  const allowed = Object.fromEntries(Object.entries(env).filter(([key]) => envAllowlist.has(key.toLowerCase())))
  const path = process.platform === 'win32'
    ? Object.entries(env).find(([key]) => key.toLowerCase() === 'path')?.[1]
    : env.PATH
  allowed.PATH = path ? dirname(process.execPath) + delimiter + path : dirname(process.execPath)
  allowed.NO_COLOR = '1'
  if (port !== undefined) allowed.PORT = String(port)
  if (token) allowed.WORKBENCH_PREVIEW_TOKEN = token
  return allowed
}

export async function terminateProcessTree(pid: number) {
  if (process.platform !== 'win32') {
    try { process.kill(-pid, 'SIGKILL') } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
    }
    return
  }
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
  try {
    await exec(join(systemRoot, 'System32/taskkill.exe'), ['/PID', String(pid), '/T', '/F'],
      { windowsHide: true, timeout: 10000 })
  } catch (error) {
    try { process.kill(pid, 0) } catch { return }
    throw error
  }
}

type ActiveRun = {
  roundId: string
  child: ChildProcess
  done: Promise<CommandResult>
  stop: (reason: 'timed_out' | 'unknown') => Promise<void>
}

export function createRunner(db: Database, options: {
  npmCli?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; redact?: (text: string) => string
} = {}) {
  const active = new Map<string, ActiveRun>()
  const projects = createProjectStore(db)
  const proposals = createProposalStore(db)
  const npmCli = options.npmCli ?? join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
  const query = `SELECT id AS runId, operation, started_at AS startedAt, ended_at AS endedAt,
    exit_code AS exitCode, outcome, id AS outputRef FROM command_runs`
  function startOperation(roundId: string, operation: Operation, previewPort?: number, previewToken?: string) {
    if (!operations.includes(operation)) throw new ProjectError('OPERATION_NOT_ALLOWED', '此命令不在工作台允许的操作列表中。')
    const round = proposals.requireRound(roundId)
    proposals.assertApproved(roundId, round.proposalVersion)
    if (round.runState !== 'active') throw new ProjectError('RUN_INACTIVE', '请先恢复此轮次。', 409)
    const project = projects.getProject(round.projectId)
    if (!project) throw new ProjectError('WORKSPACE_INVALID', '找不到此轮次绑定的项目目录。', 409)
    const cwd = requireWorkspaceRoot(project.root)
    const runId = randomUUID()
    const startedAt = new Date().toISOString()
    db.prepare("INSERT INTO command_runs (id, round_id, operation, started_at, outcome) VALUES (?, ?, ?, ?, 'unknown')")
      .run(runId, roundId, operation, startedAt)
    const child = spawn(process.execPath, [npmCli, ...argumentsFor[operation]], {
      cwd, env: childEnvironment(options.env ?? process.env, previewPort, previewToken),
      windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
    })
    db.prepare('UPDATE command_runs SET pid = ? WHERE id = ?').run(child.pid ?? null, runId)
    let output = Buffer.alloc(0)
    let truncated = false
    function collect(chunk: Buffer) {
      if (output.length + chunk.length > outputLimit) truncated = true
      if (output.length < outputLimit) output = Buffer.concat([output, chunk.subarray(0, outputLimit - output.length)])
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    let stoppedAs: CommandStatus | null = null
    let stopRequest: Promise<void> | undefined
    let spawnFailed = false
    child.once('error', () => { spawnFailed = true })
    function stop(reason: 'timed_out' | 'unknown') {
      if (stopRequest) return stopRequest
      stoppedAs = reason
      const pid = child.pid
      stopRequest = pid ? terminateProcessTree(pid) : Promise.resolve()
      return stopRequest
    }
    const timer = operation === 'preview' ? undefined : setTimeout(() => {
      void stop('timed_out').catch(() => { stoppedAs = 'unknown' })
    }, options.timeoutMs ?? 5 * 60 * 1000)
    timer?.unref()
    const done = new Promise<CommandResult>((resolve, reject) => child.once('close', (code, signal) => {
      clearTimeout(timer)
      active.delete(runId)
      const endedAt = new Date().toISOString()
      const outcome = stoppedAs ?? (signal ? 'unknown' : code === 0 && !spawnFailed ? 'succeeded' : 'failed')
      const bounded = 'Node.js ' + process.version + '\n\n' +
        stripVTControlCharacters(output.toString()) + (truncated ? '\n[输出已截断]' : '')
      const clean = options.redact?.(bounded) ?? bounded
      try {
        db.prepare('UPDATE command_runs SET ended_at = ?, exit_code = ?, outcome = ?, output = ? WHERE id = ?')
          .run(endedAt, code, outcome, clean, runId)
        resolve({ runId, operation, startedAt, endedAt, exitCode: code, outcome, outputRef: runId })
      } catch (error) { reject(error) }
    }))
    active.set(runId, { roundId, child, done, stop })
    return { runId, pid: child.pid, done }
  }
  return {
    async runOperation(roundId: string, operation: string) {
      if (!operations.includes(operation as Operation) || operation === 'preview') {
        throw new ProjectError('OPERATION_NOT_ALLOWED', '此操作须由工作台的相应入口发起。')
      }
      return startOperation(roundId, operation as Operation).done
    },
    startPreview(roundId: string, port: number, token: string) { return startOperation(roundId, 'preview', port, token) },
    async stopOperation(runId: string) {
      const run = active.get(runId)
      if (!run) return
      await run.stop('unknown')
      await run.done
    },
    runningIds(roundId: string) {
      return [...active.entries()].filter(([, run]) => run.roundId === roundId).map(([id]) => id)
    },
    isRunning(runId: string) { return active.has(runId) },
    listResults(roundId: string) {
      return db.prepare<[string], CommandResult>(query + ' WHERE round_id = ? ORDER BY rowid').all(roundId)
    },
    getOutput(roundId: string, runId: string) {
      const row = db.prepare<[string, string], { output: string }>(
        'SELECT output FROM command_runs WHERE round_id = ? AND id = ?',
      ).get(roundId, runId)
      if (!row) throw new ProjectError('COMMAND_NOT_FOUND', '找不到这次命令记录。', 404)
      return stripVTControlCharacters(row.output)
    },
  }
}
