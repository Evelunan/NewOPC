import type { ActivityEvent, ChatMessage, CreateProjectInput, DeliverySummary, Project, Proposal, Round } from '../shared/types'

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, options)
  } catch {
    throw new Error('无法连接工作台，请检查本地服务。')
  }
  const result = await response.json().catch(() => null)
  if (response.status === 204) return undefined as T
  if (!response.ok || result === null) throw new Error(result?.message ?? '工作台请求失败，请重试。')
  return result as T
}

async function mutate<T>(path: string, input?: unknown, method = 'POST') {
  const { token } = await request<{ token: string }>('/api/session')
  return request<T>(path, {
    method,
    headers: { 'x-workbench-token': token, ...(input === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: input === undefined ? undefined : JSON.stringify(input),
  })
}

export const api = {
  listProjects: () => request<Project[]>('/api/projects'),
  getProject: (id: string) => request<Project>('/api/projects/' + encodeURIComponent(id)),
  listRounds: (id: string) => request<Round[]>('/api/projects/' + encodeURIComponent(id) + '/rounds'),
  startNextRound: (id: string, idea: string) => mutate<Round>('/api/projects/' + encodeURIComponent(id) + '/rounds', { idea }),
  createProject: (input: CreateProjectInput) => mutate<{ project: Project; round: Round }>('/api/projects', input),
  selectFolder: () => mutate<{ path: string | null }>('/api/folders/select'),
  listEvents: (id: string) => request<ActivityEvent[]>('/api/rounds/' + encodeURIComponent(id) + '/events'),
  messages: (id: string) => request<ChatMessage[]>(roundPath(id, '/messages')),
  proposals: (id: string) => request<Proposal[]>(roundPath(id, '/proposals')),
  send: (id: string, text: string, correction: boolean) => mutate(roundPath(id, correction ? '/corrections' : '/messages'), { text }),
  approve: (id: string, version: number) => mutate<Round>(roundPath(id, '/proposals/' + version + '/approve')),
  accept: (id: string) => mutate<Round>(roundPath(id, '/accept')),
  pause: (id: string) => mutate<Round>(roundPath(id, '/pause')),
  resume: (id: string) => mutate<Round>(roundPath(id, '/resume')),
  delivery: (id: string) => request<DeliverySummary>(roundPath(id, '/delivery')),
  output: async (id: string, runId: string) => (await request<{ output: string }>(roundPath(id, '/commands/' + encodeURIComponent(runId)))).output,
  preview: (id: string) => request<{ ready: boolean; url: string | null }>(roundPath(id, '/preview')),
  startPreview: (id: string) => mutate<{ url: string }>(roundPath(id, '/preview')),
  stopPreview: (id: string) => mutate<void>(roundPath(id, '/preview'), undefined, 'DELETE'),
}

function roundPath(id: string, path: string) {
  return '/api/rounds/' + encodeURIComponent(id) + path
}

export const stageLabel: Record<Round['stage'], string> = {
  clarifying: '需求澄清', awaiting_approval: '等待方案批准', planning: '制定计划',
  developing: '开发中', testing: '验证中', awaiting_acceptance: '等待验收', complete: '已完成',
}
