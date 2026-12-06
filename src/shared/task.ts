import type { ChatMessage, Operation, Proposal, RunState, Stage } from './types'

export interface TaskGrant {
  inputIds: string[]
  readPaths: string[]
  writePaths: string[]
  operations: Operation[]
}

export interface TaskStep {
  id: string
  agentId: string
  objective: string
  dependsOn: string[]
  expectedOutputs: string[]
  grant: TaskGrant
}

export interface TaskPlan {
  markdown: string
  steps: TaskStep[]
  checks: { id: string; label: string; stepId?: string }[]
}

export type PlanningResult =
  | { kind: 'reply' | 'clarify'; text: string }
  | { kind: 'plan'; text: string; plan: TaskPlan }

export interface TaskProposal extends Proposal {
  plan: TaskPlan
}

export interface TaskSummary {
  projectId: string
  roundId: string
  goal: string
  workspace: string | null
  stage: Stage
  runState: RunState
  proposalVersion: number
  approvedVersion: number | null
  createdAt: string
}

export interface TaskExecution {
  roundId: string
  version: number
  executionId: string
  createdAt: string
}

export interface StepResult {
  summary: string
  outputs: { title: string; text: string }[]
}

export interface TaskStepOutcome {
  stepId: string
  agentId: string
  status: 'pending' | 'running' | 'completed' | 'failed' | 'blocked'
  result: StepResult | null
  reason: string | null
}

export interface TaskDelivery {
  status: 'completed' | 'partial' | 'failed'
  summary: string
  outputs: (StepResult['outputs'][number] & { stepId: string; agentId: string })[]
  unfinished: Pick<TaskStepOutcome, 'stepId' | 'agentId' | 'status' | 'reason'>[]
}

export interface TaskDetail extends TaskSummary {
  messages: ChatMessage[]
  proposals: TaskProposal[]
  execution: TaskExecution | null
  steps: TaskStepOutcome[]
  delivery: TaskDelivery | null
}
