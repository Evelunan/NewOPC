import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, afterEach, expect, it } from 'vitest'
import { buildApi } from './api'
import { openDatabase } from './db'
import { createEventStore } from './events'
import { createProjectStore } from './projects'

let root: string
let db: ReturnType<typeof openDatabase>
let roundId: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'opc-events-'))
  const projectRoot = join(root, 'project')
  await mkdir(projectRoot)
  db = openDatabase(join(root, 'db.sqlite'))
  roundId = (await createProjectStore(db).createProject({ root: projectRoot, name: 'Notes', idea: 'Save notes' })).round.id
})
afterEach(async () => {
  if (db?.open) db.close()
  await rm(root, { recursive: true, force: true })
})

it('重开数据库后按 ID 排序，查询游标之后的事件', () => {
  const store = createEventStore(db)
  const first = store.appendEvent(roundId, 'task_started', { role: 'design' })
  const second = store.appendEvent(roundId, 'task_finished', { role: 'design' })
  db.close()
  db = openDatabase(join(root, 'db.sqlite'))
  const reopened = createEventStore(db)
  expect(reopened.listEvents(roundId).map(event => event.kind)).toEqual(['round_created', 'task_started', 'task_finished'])
  expect(reopened.listEvents(roundId).slice(-2)).toEqual([first, second])
  expect(reopened.listEvents(roundId, first.id)).toEqual([second])
})

it('从 Last-Event-ID 重放并继续接收新事件，各收到一次', async () => {
  const app = buildApi({ port: 0, db })
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  const store = createEventStore(db)
  const first = store.appendEvent(roundId, 'task_started', {})
  const second = store.appendEvent(roundId, 'task_finished', {})
  const controller = new AbortController()
  try {
    const response = await fetch(url + '/api/rounds/' + roundId + '/stream', {
      headers: { 'Last-Event-ID': String(first.id) }, signal: controller.signal,
    })
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    assert.ok(response.body)
    const third = store.appendEvent(roundId, 'task_started', {})
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let data = ''
    while ([...data.matchAll(/^id: (\d+)$/gm)].length < 2) {
      const chunk = await reader.read()
      expect(chunk.done).toBe(false)
      data += decoder.decode(chunk.value, { stream: true })
    }
    expect([...data.matchAll(/^id: (\d+)$/gm)].map(m => Number(m[1]))).toEqual([second.id, third.id])
  } finally {
    controller.abort()
    await app.close()
  }
})
