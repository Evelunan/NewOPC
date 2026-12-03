import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ProjectError, type createProjectStore } from '../projects/store'
import type { createAcceptance } from '../workflow/acceptance'

export interface ProjectRouteDependencies {
  projects: ReturnType<typeof createProjectStore>
  acceptance: ReturnType<typeof createAcceptance>
}

const projectInput = z.object({
  name: z.string().trim().min(1).max(120),
  root: z.string().min(1).max(32767),
  idea: z.string().trim().min(1).max(10000),
})

const nextRoundInput = z.object({ idea: z.string().trim().min(1).max(10000) })

export function registerProjectRoutes(app: FastifyInstance, deps: ProjectRouteDependencies): void {
  function requireProject(id: string) {
    const project = deps.projects.getProject(id)
    if (!project) throw new ProjectError('PROJECT_NOT_FOUND', '找不到此项目。', 404)
    return project
  }

  app.get('/api/projects', async () => deps.projects.listProjects())
  app.post('/api/projects', async (req, reply) => {
    const result = projectInput.safeParse(req.body)
    if (!result.success) throw new ProjectError('INVALID_PROJECT', '请检查项目名称、文件夹路径和项目想法。')
    return reply.code(201).send(await deps.projects.createProject(result.data))
  })
  app.get<{ Params: { id: string } }>('/api/projects/:id', async req => requireProject(req.params.id))
  app.get<{ Params: { id: string } }>('/api/projects/:id/rounds', async req => {
    requireProject(req.params.id)
    return deps.projects.listRounds(req.params.id)
  })
  app.post<{ Params: { id: string } }>('/api/projects/:id/rounds', async (req, reply) => {
    const result = nextRoundInput.safeParse(req.body)
    if (!result.success) throw new ProjectError('INVALID_MESSAGE', '请输入下一轮的开发想法。')
    return reply.code(201).send(deps.acceptance.startNextRound(req.params.id, result.data.idea))
  })
}
