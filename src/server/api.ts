import Fastify from 'fastify'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import fastifyStatic from '@fastify/static'
import type { Database } from 'better-sqlite3'
import { z } from 'zod'
import { pickWindowsFolder, type FolderPicker } from './runtime/folder-picker'
import { createProjectStore, ProjectError } from './projects/store'
import { createEventStore } from './projects/events'
import type { ServerResponse } from 'node:http'
import type { ActivityEvent } from '../shared/types'
import { createProposalStore } from './projects/proposals'
import { createWorkflow } from './workflow/approval'
import { createChat } from './workflow/chat'
import type { ChatAgent } from './ai/agents'
import { createDevelopment, type DevelopmentOptions } from './workflow/tasks'
import { createControl } from './workflow/control'
import { createPreview } from './runtime/preview'
import { createAcceptance } from './workflow/acceptance'

export interface ApiDependencies {
  port: number
  token?: string
  webRoot?: string
  db?: Database
  pickFolder?: FolderPicker
  chatAgent?: ChatAgent
  development?: DevelopmentOptions
}

const projectInput = z.object({
  name: z.string().trim().min(1).max(120),
  root: z.string().min(1).max(32767),
  idea: z.string().trim().min(1).max(10000),
})

function eventCursor(value: unknown): number {
  if (value === undefined) return 0
  if (typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value)
  throw new ProjectError('INVALID_CURSOR', '活动记录的位置无效，请刷新页面。')
}

export function buildApi(deps: ApiDependencies) {
  const app = Fastify({ logger: false })
  const token = deps.token ?? randomBytes(32).toString('hex')
  app.addHook('onRequest', async (req, reply) => {
    const port = req.raw.socket.localPort ?? deps.port
    const host = '127.0.0.1' + (port === 80 ? '' : ':' + port)
    const origin = req.headers.origin
    if (req.headers.host !== host || (origin !== undefined && origin !== 'http://' + host)) {
      return reply.code(403).send({ code: 'LOCAL_ONLY', message: '请使用本机工作台地址。' })
    }
    if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-workbench-token'] !== token) {
      return reply.code(403).send({ code: 'SESSION_REQUIRED', message: '请刷新工作台页面后重试。' })
    }
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('X-Frame-Options', 'DENY')
    reply.header('Cross-Origin-Resource-Policy', 'same-origin')
  })
  app.get('/api/health', async () => ({ ok: true }))
  app.get('/api/session', async (_req, reply) => reply.header('Cache-Control', 'no-store').send({ token }))
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ProjectError) {
      return reply.code(error.statusCode).send({ code: error.code, message: error.message })
    }
    const statusCode = (error as { statusCode?: number }).statusCode
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      return reply.code(statusCode).send({ code: 'INVALID_REQUEST', message: '请求格式有误，请检查后重试。' })
    }
    return reply.code(500).send({ code: 'INTERNAL_ERROR', message: '工作台遇到问题，请重试。' })
  })
  if (deps.db) {
    const projects = createProjectStore(deps.db)
    const events = createEventStore(deps.db)
    const proposals = createProposalStore(deps.db)
    const workflow = createWorkflow(deps.db)
    const acceptance = createAcceptance(deps.db)
    const chat = createChat(deps.db, workflow, deps.chatAgent)
    const development = deps.development && createDevelopment(deps.db, deps.development)
    const control = development && deps.development && createControl(deps.db, {
      development, runner: deps.development.runner, workflow,
      revise: (id, text) => chat.sendUserMessage(id, text),
    })
    if (control) app.addHook('onReady', () => control.reconcileAtStartup())
    const preview = deps.development && createPreview(deps.db, deps.development.runner)
    if (preview) {
      app.addHook('onReady', () => preview.reconcile())
      app.addHook('preClose', () => preview.close())
      app.get<{ Params: { id: string } }>('/api/rounds/:id/preview', async req => {
        requireRound(req.params.id)
        return preview.get(req.params.id)
      })
      app.post<{ Params: { id: string } }>('/api/rounds/:id/preview', async req => preview.startPreview(req.params.id))
      app.delete<{ Params: { id: string } }>('/api/rounds/:id/preview', async (req, reply) => {
        requireRound(req.params.id)
        await preview.stopPreview(req.params.id)
        return reply.code(204).send()
      })
    }
    const streams = new Set<ServerResponse>()
    app.addHook('preClose', async () => {
      for (const stream of streams) stream.end()
    })
    function requireRound(id: string) {
      proposals.requireRound(id)
    }
    function requireProject(id: string) {
      const project = projects.getProject(id)
      if (!project) throw new ProjectError('PROJECT_NOT_FOUND', '找不到此项目。', 404)
      return project
    }
    app.get('/api/projects', async () => projects.listProjects())
    app.post('/api/projects', async (req, reply) => {
      const result = projectInput.safeParse(req.body)
      if (!result.success) throw new ProjectError('INVALID_PROJECT', '请检查项目名称、文件夹路径和项目想法。')
      return reply.code(201).send(await projects.createProject(result.data))
    })
    app.get<{ Params: { id: string } }>('/api/projects/:id', async req => requireProject(req.params.id))
    app.get<{ Params: { id: string } }>('/api/projects/:id/rounds', async req => {
      requireProject(req.params.id)
      return projects.listRounds(req.params.id)
    })
    app.post<{ Params: { id: string } }>('/api/projects/:id/rounds', async (req, reply) => {
      const result = z.object({ idea: z.string().trim().min(1).max(10000) }).safeParse(req.body)
      if (!result.success) throw new ProjectError('INVALID_MESSAGE', '请输入下一轮的开发想法。')
      return reply.code(201).send(acceptance.startNextRound(req.params.id, result.data.idea))
    })
    app.post<{ Params: { id: string } }>('/api/rounds/:id/accept', async req => acceptance.acceptRound(req.params.id))
    app.post('/api/folders/select', async () => ({ path: await (deps.pickFolder ?? pickWindowsFolder)() }))
    app.get<{ Params: { id: string } }>('/api/rounds/:id/proposals', async req => proposals.listProposals(req.params.id))
    app.get<{ Params: { id: string } }>('/api/rounds/:id/messages', async req => chat.listMessages(req.params.id))
    app.post<{ Params: { id: string } }>('/api/rounds/:id/messages', async req => {
      const result = z.object({ text: z.string().trim().min(1).max(10000) }).safeParse(req.body)
      if (!result.success) throw new ProjectError('INVALID_MESSAGE', '请输入有效的消息。')
      return chat.sendUserMessage(req.params.id, result.data.text)
    })
    app.post<{ Params: { id: string; version: string } }>('/api/rounds/:id/proposals/:version/approve', async req => {
      const approved = await workflow.resumeRound(req.params.id, { kind: 'approve', version: eventCursor(req.params.version) })
      if (control && approved.stage === 'planning') control.start(approved.id)
      return approved
    })
    if (development && deps.development) {
      const { runner } = deps.development
      app.get<{ Params: { id: string } }>('/api/rounds/:id/delivery', async req => {
        requireRound(req.params.id)
        return { ...development.delivery.getDelivery(req.params.id), previewReady: preview?.get(req.params.id).ready ?? false }
      })
      app.get<{ Params: { id: string; runId: string } }>('/api/rounds/:id/commands/:runId', async req => {
        requireRound(req.params.id)
        return { output: runner.getOutput(req.params.id, req.params.runId) }
      })
    }
    if (control) {
      app.addHook('preClose', async () => {
        const rows = deps.db!.prepare<[], { id: string }>('SELECT id FROM rounds').all()
        await Promise.all(rows.filter(({ id }) => development?.isActive(id)).map(({ id }) => control.requestPause(id)))
      })
      app.post<{ Params: { id: string } }>('/api/rounds/:id/pause', async (req, reply) => {
        void control.requestPause(req.params.id).catch(() => {})
        return reply.code(202).send(proposals.requireRound(req.params.id))
      })
      app.post<{ Params: { id: string } }>('/api/rounds/:id/resume', async req => control.resumePaused(req.params.id))
      app.post<{ Params: { id: string } }>('/api/rounds/:id/corrections', async req => {
        const result = z.object({ text: z.string().trim().min(1).max(10000) }).safeParse(req.body)
        if (!result.success) throw new ProjectError('INVALID_MESSAGE', '请输入有效的修正要求。')
        return control.submitCorrection(req.params.id, result.data.text)
      })
    }
    app.get<{ Params: { id: string }; Querystring: { after?: string } }>('/api/rounds/:id/events', async req => {
      requireRound(req.params.id)
      return events.listEvents(req.params.id, eventCursor(req.query.after))
    })
    app.get<{ Params: { id: string }; Querystring: { after?: string } }>('/api/rounds/:id/stream', async (req, reply) => {
      const roundId = req.params.id
      requireRound(roundId)
      let cursor = eventCursor(req.headers['last-event-id'] ?? req.query.after)
      reply.hijack()
      const stream = reply.raw
      streams.add(stream)
      stream.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Cross-Origin-Resource-Policy': 'same-origin',
      })
      stream.write('retry: 1000\n\n')
      function send(event: ActivityEvent) {
        if (event.id <= cursor || stream.destroyed || stream.writableEnded) return
        cursor = event.id
        if (!stream.write('id: ' + event.id + '\ndata: ' + JSON.stringify(event) + '\n\n')) stream.destroy()
      }
      const unsubscribe = events.subscribe(roundId, send)
      const heartbeat = setInterval(() => {
        if (!stream.write(': heartbeat\n\n')) stream.destroy()
      }, 15000)
      stream.once('close', () => {
        clearInterval(heartbeat)
        unsubscribe()
        streams.delete(stream)
      })
      for (const event of events.listEvents(roundId, cursor)) send(event)
    })
  }
  if (deps.webRoot) app.register(fastifyStatic, { root: resolve(deps.webRoot) })
  return app
}
