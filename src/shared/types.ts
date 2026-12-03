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

export interface ActivityEvent {
  id: number
  roundId: string
  kind: string
  payload: Record<string, unknown>
  createdAt: string
}

export interface Proposal {
  roundId: string
  version: number
  markdown: string
  createdAt: string
}

export type Decision = { kind: 'approve'; version: number } | { kind: 'revise'; feedback: string }

export interface ChatMessage {
  id: number
  roundId: string
  role: 'user' | 'assistant'
  text: string
  createdAt: string
}

export type Operation = 'install' | 'build' | 'test' | 'preview'
export type CommandStatus = 'succeeded' | 'failed' | 'timed_out' | 'cancelled' | 'unknown'
export interface CommandResult {
  runId: string
  operation: Operation
  startedAt: string
  endedAt: string | null
  exitCode: number | null
  outcome: CommandStatus
  outputRef: string
}
