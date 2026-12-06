import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ProjectError } from '../projects/store'
import type { createTaskStore } from '../projects/task-store'
import type { TaskPlanner } from '../workflow/task-plan'
import type { createTaskOrchestrator } from '../workflow/task-orchestrator'
import { parseEventCursor } from './validation'

const taskInput = z.object({
  goal: z.string().trim().min(1).max(10000),
  workspace: z.string().min(1).max(32767).optional(),
})
const messageInput = z.object({ text: z.string().trim().min(1).max(10000) })

export function registerTaskRoutes(
  app: FastifyInstance, tasks: ReturnType<typeof createTaskStore>, planner?: TaskPlanner,
  orchestrator?: ReturnType<typeof createTaskOrchestrator>,
) {
  const busy = new Set<string>()
  app.post('/api/tasks', async (req, reply) => {
    const input = taskInput.safeParse(req.body)
    if (!input.success) throw new ProjectError('INVALID_TASK', '请检查目标和工作区路径。')
    return reply.code(201).send(await tasks.createTask(input.data))
  })
  app.get('/api/tasks', async () => tasks.listTasks())
  app.get<{ Params: { roundId: string } }>('/api/tasks/:roundId', async req => tasks.getTask(req.params.roundId))
  app.post<{ Params: { roundId: string } }>('/api/tasks/:roundId/messages', async req => {
    const id = req.params.roundId
    tasks.requireTask(id)
    const input = messageInput.safeParse(req.body)
    if (!input.success) throw new ProjectError('INVALID_MESSAGE', '请输入有效的消息。')
    if (!planner) throw new ProjectError('MODEL_NOT_CONFIGURED', '请检查工作台的模型配置后重试。', 503)
    if (busy.has(id)) throw new ProjectError('MESSAGE_IN_PROGRESS', '正在处理上一条消息，请稍等。', 409)
    busy.add(id)
    try {
      const { user, planning } = tasks.beginMessage(id, input.data.text)
      const result = await planner(planning).catch((error: unknown) => {
        if (error instanceof ProjectError && error.code === 'INVALID_TASK_PLAN') throw error
        throw new ProjectError('MODEL_REQUEST_FAILED', '模型没有完成回复。请检查模型连接，然后重新发送消息。', 503)
      })
      return { user, ...tasks.finishMessage(id, user.id, result) }
    } finally {
      busy.delete(id)
    }
  })
  app.post<{ Params: { roundId: string; version: string } }>(
    '/api/tasks/:roundId/proposals/:version/approve',
    async req => {
      const execution = tasks.approve(req.params.roundId, parseEventCursor(req.params.version))
      void orchestrator?.runApproved(execution.roundId, execution.version).catch(() => {
        app.log.error('通用任务调度未能完成。')
      })
      return execution
    },
  )
}
