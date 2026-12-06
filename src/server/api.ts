import Fastify from 'fastify'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import fastifyStatic from '@fastify/static'
import type { Database } from 'better-sqlite3'
import type { FolderPicker } from './runtime/folder-picker'
import { createProjectStore, ProjectError } from './projects/store'
import { createTaskStore } from './projects/task-store'
import { createEventStore } from './projects/events'
import { createProposalStore } from './projects/proposals'
import { createWorkflow } from './workflow/approval'
import { createChat } from './workflow/chat'
import type { ChatAgent } from './ai/agents'
import type { TaskPlanner } from './workflow/task-plan'
import type { BuiltinAgent, TaskSummarizer } from './ai/task-agents'
import { createTaskOrchestrator } from './workflow/task-orchestrator'
import { createDevelopment, type DevelopmentOptions } from './workflow/tasks'
import { createControl } from './workflow/control'
import { createPreview } from './runtime/preview'
import { createAcceptance } from './workflow/acceptance'
import { registerSystemRoutes } from './routes/system'
import { registerProjectRoutes } from './routes/projects'
import { registerRoundRoutes } from './routes/rounds'
import { registerEventRoutes } from './routes/events'
import { registerTaskRoutes } from './routes/tasks'

export interface ApiDependencies {
  port: number
  token?: string
  webRoot?: string
  db?: Database
  pickFolder?: FolderPicker
  chatAgent?: ChatAgent
  taskPlanner?: TaskPlanner
  taskAgents?: readonly BuiltinAgent[]
  taskSummarizer?: TaskSummarizer
  development?: DevelopmentOptions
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
  registerSystemRoutes(app, { token, pickFolder: deps.pickFolder })
  if (deps.db) {
    const projects = createProjectStore(deps.db)
    const tasks = createTaskStore(deps.db)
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
    }
    function requireRound(id: string) {
      proposals.requireRound(id)
    }
    registerProjectRoutes(app, { projects, acceptance })
    const orchestrator = deps.taskAgents && createTaskOrchestrator(deps.db, {
      agents: deps.taskAgents, summarize: deps.taskSummarizer,
    })
    if (orchestrator) app.addHook('preClose', () => orchestrator.close())
    registerTaskRoutes(app, tasks, deps.taskPlanner, orchestrator)
    registerEventRoutes(app, { events, requireRound })
    if (control) {
      app.addHook('preClose', async () => {
        const rows = deps.db!.prepare<[], { id: string }>('SELECT id FROM rounds').all()
        await Promise.all(rows.filter(({ id }) => development?.isActive(id)).map(({ id }) => control.requestPause(id)))
      })
    }
    app.register(async roundRoutes => {
      registerRoundRoutes(roundRoutes, {
        proposals, workflow, chat, acceptance, development, control, preview, runner: deps.development?.runner,
        isGenericRound: tasks.isGenericRound,
      })
    })
  }
  if (deps.webRoot) app.register(fastifyStatic, { root: resolve(deps.webRoot) })
  return app
}
