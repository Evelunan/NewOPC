import type { ActivityEvent, CreateProjectInput, Project, Round } from '../shared/types'

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, options)
  } catch {
    throw new Error('无法连接工作台，请检查本地服务。')
  }
  const result = await response.json().catch(() => null)
  if (!response.ok || result === null) throw new Error(result?.message ?? '工作台请求失败，请重试。')
  return result as T
}

async function post<T>(path: string, input?: unknown) {
  const { token } = await request<{ token: string }>('/api/session')
  return request<T>(path, {
    method: 'POST',
    headers: { 'x-workbench-token': token, ...(input === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: input === undefined ? undefined : JSON.stringify(input),
  })
}

export const api = {
  listProjects: () => request<Project[]>('/api/projects'),
  getProject: (id: string) => request<Project>('/api/projects/' + encodeURIComponent(id)),
  listRounds: (id: string) => request<Round[]>('/api/projects/' + encodeURIComponent(id) + '/rounds'),
  createProject: (input: CreateProjectInput) => post<{ project: Project; round: Round }>('/api/projects', input),
  selectFolder: () => post<{ path: string | null }>('/api/folders/select'),
  listEvents: (id: string) => request<ActivityEvent[]>('/api/rounds/' + encodeURIComponent(id) + '/events'),
}

export const stageLabel: Record<Round['stage'], string> = {
  clarifying: '需求澄清', awaiting_approval: '等待方案批准', planning: '制定计划',
  developing: '开发中', testing: '验证中', awaiting_acceptance: '等待验收', complete: '已完成',
}
