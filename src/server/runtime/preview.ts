import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Database } from 'better-sqlite3'
import { createEventStore } from '../projects/events'
import { ProjectError } from '../projects/store'
import { createProposalStore } from '../projects/proposals'
import type { createRunner } from './runner'

async function reservePort() {
  const socket = createServer()
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject)
    socket.listen(0, '127.0.0.1', resolve)
  })
  const address = socket.address()
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()))
  if (!address || typeof address === 'string') throw new Error('No preview port')
  return address.port
}

async function healthy(url: string, token: string) {
  try {
    const response = await fetch(url + '/__workbench', {
      headers: { 'x-workbench-preview': token }, signal: AbortSignal.timeout(500), redirect: 'error',
    })
    return response.ok && await response.text() === 'ready'
  } catch { return false }
}

export function createPreview(db: Database, runner: ReturnType<typeof createRunner>) {
  const proposals = createProposalStore(db)
  const events = createEventStore(db)
  const pending = new Map<string, Promise<{ url: string }>>()
  const handles = new Map<string, { url: string; token: string; runId: string; ready: boolean }>()
  function closed(id: string, handle: { runId: string }) {
    if (handles.get(id) !== handle) return
    handles.delete(id)
    db.prepare("UPDATE previews SET state = 'stopped' WHERE run_id = ?").run(handle.runId)
    events.appendEvent(id, 'preview_closed', { message: '预览已关闭' })
  }
  async function stopPreview(id: string) {
    const handle = handles.get(id)
    if (!handle) return
    try { await runner.stopOperation(handle.runId) } finally {
      if (!runner.isRunning(handle.runId)) closed(id, handle)
    }
  }
  async function start(id: string) {
    const round = proposals.requireRound(id)
    if (round.stage !== 'awaiting_acceptance' && round.stage !== 'complete') {
      throw new ProjectError('PREVIEW_UNAVAILABLE', '通过构建和测试后才可启动预览。', 409)
    }
    const existing = handles.get(id)
    if (existing?.ready && runner.isRunning(existing.runId) && await healthy(existing.url, existing.token)) {
      return { url: existing.url }
    }
    if (existing) await stopPreview(id)
    const stale = db.prepare<[string], { pid: number | null }>(
      "SELECT pid FROM previews WHERE round_id = ? AND state = 'unverified'",
    ).get(id)
    if (stale?.pid) {
      let stillRunning = true
      try { process.kill(stale.pid, 0) } catch (error) {
        stillRunning = (error as NodeJS.ErrnoException).code !== 'ESRCH'
      }
      if (stillRunning) throw new ProjectError('PREVIEW_PROCESS_UNVERIFIED', '请核查上次的预览进程后重试。', 409)
    }
    const port = await reservePort()
    const token = randomBytes(24).toString('hex')
    const url = 'http://127.0.0.1:' + port
    const run = runner.startPreview(id, port, token)
    const handle = { url, token, runId: run.runId, ready: false }
    handles.set(id, handle)
    db.prepare(`
      INSERT INTO previews (round_id, run_id, pid, port, state) VALUES (?, ?, ?, ?, 'starting')
      ON CONFLICT(round_id) DO UPDATE SET run_id = excluded.run_id, pid = excluded.pid, port = excluded.port, state = 'starting'
    `).run(id, run.runId, run.pid ?? null, port)
    void run.done.catch(() => {}).finally(() => closed(id, handle))
    const deadline = Date.now() + 15000
    while (runner.isRunning(run.runId) && Date.now() < deadline) {
      if (await healthy(url, token) && runner.isRunning(run.runId)) {
        handle.ready = true
        db.prepare("UPDATE previews SET state = 'ready' WHERE run_id = ?").run(run.runId)
        events.appendEvent(id, 'preview_ready', { message: '预览已就绪' })
        return { url }
      }
      await sleep(180)
    }
    await stopPreview(id)
    throw new ProjectError('PREVIEW_FAILED', '预览未通过健康检查，请查看命令结果后重试。', 503)
  }
  return {
    startPreview(id: string) {
      const existing = pending.get(id)
      if (existing) return existing
      const operation = start(id).finally(() => { pending.delete(id) })
      pending.set(id, operation)
      return operation
    },
    get(id: string) {
      const handle = handles.get(id)
      return handle?.ready && runner.isRunning(handle.runId) ? { ready: true, url: handle.url } : { ready: false, url: null }
    },
    stopPreview,
    async reconcile() {
      const previous = db.prepare<[], { round_id: string }>(
        "SELECT round_id FROM previews WHERE state IN ('ready','starting')",
      ).all()
      for (const { round_id } of previous) {
        db.prepare("UPDATE previews SET state = 'unverified' WHERE round_id = ?").run(round_id)
        events.appendEvent(round_id, 'preview_reconciled', { message: '工作台重启后需重新验证预览。' })
      }
    },
    async close() {
      await Promise.all([...handles.keys()].map(stopPreview))
    },
  }
}
