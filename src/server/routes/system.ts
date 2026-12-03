import type { FastifyInstance } from 'fastify'
import { pickWindowsFolder, type FolderPicker } from '../runtime/folder-picker'

export interface SystemRouteDependencies {
  token: string
  pickFolder?: FolderPicker
}

export function registerSystemRoutes(app: FastifyInstance, deps: SystemRouteDependencies): void {
  app.get('/api/health', async () => ({ ok: true }))
  app.get('/api/session', async (_req, reply) => reply.header('Cache-Control', 'no-store').send({ token: deps.token }))
  app.post('/api/folders/select', async () => ({ path: await (deps.pickFolder ?? pickWindowsFolder)() }))
}
