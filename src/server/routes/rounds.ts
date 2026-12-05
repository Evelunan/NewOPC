import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ProjectError } from '../projects/store'
import type { createProposalStore } from '../projects/proposals'
import type { createWorkflow } from '../workflow/approval'
import type { createChat } from '../workflow/chat'
import type { createDevelopment, DevelopmentOptions } from '../workflow/tasks'
import type { createControl } from '../workflow/control'
import type { createPreview } from '../runtime/preview'
import type { createAcceptance } from '../workflow/acceptance'
import { parseEventCursor } from './validation'

export interface RoundRouteDependencies {
  proposals: ReturnType<typeof createProposalStore>
  workflow: ReturnType<typeof createWorkflow>
  chat: ReturnType<typeof createChat>
  acceptance: ReturnType<typeof createAcceptance>
  isGenericRound: (id: string) => boolean
  development?: ReturnType<typeof createDevelopment>
  control?: ReturnType<typeof createControl>
  preview?: ReturnType<typeof createPreview>
  runner?: DevelopmentOptions['runner']
}

const messageInput = z.object({ text: z.string().trim().min(1).max(10000) })

export function registerRoundRoutes(app: FastifyInstance, deps: RoundRouteDependencies): void {
  app.addHook('preHandler', async req => {
    const { id } = req.params as { id: string }
    if (deps.isGenericRound(id)) throw new ProjectError('ROUND_NOT_FOUND', '找不到此开发轮次。', 404)
  })
  function requireRound(id: string) {
    deps.proposals.requireRound(id)
  }

  app.post<{ Params: { id: string } }>('/api/rounds/:id/accept', async req => deps.acceptance.acceptRound(req.params.id))
  app.get<{ Params: { id: string } }>('/api/rounds/:id/proposals', async req => deps.proposals.listProposals(req.params.id))
  app.get<{ Params: { id: string } }>('/api/rounds/:id/messages', async req => deps.chat.listMessages(req.params.id))
  app.post<{ Params: { id: string } }>('/api/rounds/:id/messages', async req => {
    const result = messageInput.safeParse(req.body)
    if (!result.success) throw new ProjectError('INVALID_MESSAGE', '请输入有效的消息。')
    return deps.chat.sendUserMessage(req.params.id, result.data.text)
  })
  app.post<{ Params: { id: string; version: string } }>('/api/rounds/:id/proposals/:version/approve', async req => {
    const approved = await deps.workflow.resumeRound(req.params.id, { kind: 'approve', version: parseEventCursor(req.params.version) })
    if (deps.control && approved.stage === 'planning') deps.control.start(approved.id)
    return approved
  })

  if (deps.preview) {
    app.get<{ Params: { id: string } }>('/api/rounds/:id/preview', async req => {
      requireRound(req.params.id)
      return deps.preview!.get(req.params.id)
    })
    app.post<{ Params: { id: string } }>('/api/rounds/:id/preview', async req => deps.preview!.startPreview(req.params.id))
    app.delete<{ Params: { id: string } }>('/api/rounds/:id/preview', async (req, reply) => {
      requireRound(req.params.id)
      await deps.preview!.stopPreview(req.params.id)
      return reply.code(204).send()
    })
  }

  if (deps.development && deps.runner) {
    app.get<{ Params: { id: string } }>('/api/rounds/:id/delivery', async req => {
      requireRound(req.params.id)
      return { ...deps.development!.delivery.getDelivery(req.params.id), previewReady: deps.preview?.get(req.params.id).ready ?? false }
    })
    app.get<{ Params: { id: string; runId: string } }>('/api/rounds/:id/commands/:runId', async req => {
      requireRound(req.params.id)
      return { output: deps.runner!.getOutput(req.params.id, req.params.runId) }
    })
  }

  if (deps.control) {
    app.post<{ Params: { id: string } }>('/api/rounds/:id/pause', async (req, reply) => {
      void deps.control!.requestPause(req.params.id).catch(() => {})
      return reply.code(202).send(deps.proposals.requireRound(req.params.id))
    })
    app.post<{ Params: { id: string } }>('/api/rounds/:id/resume', async req => deps.control!.resumePaused(req.params.id))
    app.post<{ Params: { id: string } }>('/api/rounds/:id/corrections', async req => {
      const result = messageInput.safeParse(req.body)
      if (!result.success) throw new ProjectError('INVALID_MESSAGE', '请输入有效的修正要求。')
      return deps.control!.submitCorrection(req.params.id, result.data.text)
    })
  }
}
