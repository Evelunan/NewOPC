export type Stage = 'clarifying' | 'awaiting_approval' | 'planning' | 'developing' |
  'testing' | 'awaiting_acceptance' | 'complete'
export type RunState = 'active' | 'pausing' | 'paused' | 'needs_user'

export interface Project {
  id: string
  name: string
  root: string
  createdAt: string
}

export interface Round {
  id: string
  projectId: string
  threadId: string
  stage: Stage
  runState: RunState
  proposalVersion: number
  approvedVersion: number | null
}

export interface CreateProjectInput {
  name: string
  root: string
  idea: string
}
