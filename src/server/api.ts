import Fastify from 'fastify'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import fastifyStatic from '@fastify/static'

export interface ApiDependencies {
  port: number
  token?: string
  webRoot?: string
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
  if (deps.webRoot) app.register(fastifyStatic, { root: resolve(deps.webRoot) })
  return app
}
