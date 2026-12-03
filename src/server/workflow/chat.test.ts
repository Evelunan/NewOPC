import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { buildApi } from '../api'
import { openDatabase } from '../db'
import { createEventStore } from '../projects/events'
import { createProjectStore } from '../projects/store'
import type { ChatAgent } from '../ai/agents'

async function fixture(run: (db: ReturnType<typeof openDatabase>, root: string, id: string) => Promise<void>) {
  const temp = await mkdtemp(join(tmpdir(), 'opc-chat-'))
  const root = join(temp, 'project')
  await mkdir(root)
  const db = openDatabase(join(temp, 'db.sqlite'))
  try {
    const { round } = await createProjectStore(db).createProject({ name: 'Notes', root, idea: '记录笔记' })
    await run(db, root, round.id)
  } finally { db.close(); await rm(temp, { recursive: true, force: true }) }
}
const headers = { host: '127.0.0.1:4315', 'x-workbench-token': 'fixture' }

it('持久化对话，澄清后生成带版本的方案，修改后等待新批准', async () => {
  await fixture(async (db, root, id) => {
    const chatAgent: ChatAgent = async (conversation, report) => {
      report('running')
      const latest = conversation.messages.at(-1)?.text
      if (latest === '我想做笔记应用') {
        report('waiting')
        return { reply: '想记录哪些内容？' }
      }
      report('completed')
      return { reply: '请确认方案。', proposal: '# 方案\n' + latest }
    }
    const app = buildApi({ port: 4315, db, token: 'fixture', chatAgent })
    const path = '/api/rounds/' + id
    const send = (text: string) => app.inject({ method: 'POST', url: path + '/messages', headers, payload: { text } })
    try {
      expect((await send('我想做笔记应用')).statusCode).toBe(200)
      expect(createEventStore(db).listEvents(id).filter(event => event.kind === 'agent_status')
        .map(({ payload }) => [payload.role, payload.status])).toEqual([
        ['main', 'running'], ['design', 'running'], ['design', 'waiting'], ['main', 'waiting'],
      ])
      expect((await send('支持编辑')).statusCode).toBe(200)
      expect((await send('加上标签')).statusCode).toBe(200)
      const proposals = await app.inject({ url: path + '/proposals', headers })
      expect(proposals.json().map((item: { version: number }) => item.version)).toEqual([1, 2])
      const history = await app.inject({ url: path + '/messages', headers })
      expect(history.json().map((item: { role: string }) => item.role)).toEqual([
        'user', 'assistant', 'user', 'assistant', 'user', 'assistant',
      ])
      const events = createEventStore(db).listEvents(id).filter(event => event.kind === 'agent_status')
      expect(events.some(event => event.payload.role === 'design' && event.payload.status === 'completed')).toBe(true)
      expect(await readdir(root)).toEqual([])
    } finally { await app.close() }
  })
})

it('模型失败时保留用户消息、提供重试提示且不保存模型错误明文', async () => {
  await fixture(async (db, _root, id) => {
    const app = buildApi({ port: 4315, db, token: 'fixture', chatAgent: async () => { throw Error('synthetic-sensitive-value') } })
    const path = '/api/rounds/' + id
    try {
      const failure = await app.inject({ method: 'POST', url: path + '/messages', headers, payload: { text: '试用' } })
      expect(failure.statusCode).toBe(503)
      expect(failure.body).not.toContain('synthetic-sensitive-value')
      expect(createProjectStore(db).getRound(id)?.runState).toBe('needs_user')
      expect(createEventStore(db).listEvents(id).filter(event => event.kind === 'agent_status')
        .map(({ payload }) => [payload.role, payload.status])).toEqual([['main', 'running'], ['main', 'blocked']])
      expect((await app.inject({ url: path + '/proposals', headers })).json()).toEqual([])
      expect((await app.inject({ url: path + '/messages', headers })).json()).toHaveLength(1)
    } finally { await app.close() }
  })
})
