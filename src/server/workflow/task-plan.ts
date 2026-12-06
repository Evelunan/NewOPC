import type { ChatOpenAI } from '@langchain/openai'
import { z } from 'zod'
import type { ChatMessage } from '../../shared/types'
import type { PlanningResult, TaskPlan } from '../../shared/task'
import { ProjectError } from '../projects/store'
import { taskAgentRoles } from '../ai/task-agents'

const name = z.string().trim().min(1).max(120)
const text = z.string().trim().min(1).max(10000)
const references = z.array(name).max(100)
const paths = z.array(z.string().trim().min(1).max(32767)).max(100)
const planSchema = z.object({
  markdown: z.string().trim().min(1).max(40000),
  steps: z.array(z.object({
    id: name,
    agentId: name,
    objective: text,
    dependsOn: references,
    expectedOutputs: z.array(text).min(1).max(100),
    grant: z.object({
      inputIds: references,
      readPaths: paths,
      writePaths: paths,
      operations: z.array(z.enum(['install', 'build', 'test', 'preview'])).max(4),
    }),
  })).min(1).max(100),
  checks: z.array(z.object({ id: name, label: text, stepId: name.optional() })).min(1).max(100),
})

const modelResult = z.object({
  kind: z.enum(['reply', 'clarify', 'plan']),
  text,
  plan: planSchema.optional(),
})

function invalidPlan(message: string): never {
  throw new ProjectError('INVALID_TASK_PLAN', message, 422)
}

function validatePlan(plan: TaskPlan) {
  const steps = new Map(plan.steps.map(step => [step.id, step]))
  if (steps.size !== plan.steps.length) invalidPlan('方案中的步骤 ID 不可重复。')

  const visiting = new Set<string>()
  const visited = new Set<string>()
  function visit(id: string) {
    if (visited.has(id)) return
    if (visiting.has(id)) invalidPlan('方案中的步骤依赖不可形成循环。')
    const step = steps.get(id)
    if (!step) invalidPlan('方案中的步骤依赖必须指向本版方案的步骤。')
    visiting.add(id)
    step.dependsOn.forEach(visit)
    visiting.delete(id)
    visited.add(id)
  }
  steps.forEach(step => visit(step.id))

  if (new Set(plan.checks.map(check => check.id)).size !== plan.checks.length) {
    invalidPlan('方案中的验收项 ID 不可重复。')
  }
  if (plan.checks.some(check => check.stepId !== undefined && !steps.has(check.stepId))) {
    invalidPlan('验收项引用的步骤必须存在于本版方案。')
  }
}

export function parsePlanningResult(input: unknown): PlanningResult {
  const result = modelResult.safeParse(input)
  if (!result.success) invalidPlan('主 Agent 返回的方案或回复格式无效。')
  const { kind, text, plan } = result.data
  if (kind !== 'plan') return { kind, text }
  if (!plan) invalidPlan('主 Agent 没有提供结构化方案。')
  validatePlan(plan)
  return { kind, text, plan }
}

export interface TaskPlanningInput {
  goal: string
  hasWorkspace: boolean
  messages: ChatMessage[]
  currentPlan: TaskPlan | null
}

export type TaskPlanner = (input: TaskPlanningInput) => Promise<PlanningResult>

export function createTaskPlanner(model: ChatOpenAI, redact: (value: string) => string): TaskPlanner {
  const planner = model.withStructuredOutput(modelResult, { name: 'plan_workbench_task', method: 'functionCalling' })
  return async ({ goal, hasWorkspace, messages, currentPlan }) => {
    const result = await planner.invoke([
      ['system', [
        '你是本地任务工作台的主 Agent。简单问题用 reply 回答，信息不足用 clarify 追问，需要执行时用 plan 提交待用户批准的方案。',
        '方案需包含面向用户的 Markdown、步骤、权限、预期成果和可核对的验收项。用简短且唯一的 ID 表示步骤和验收项。',
        '从 ' + Object.entries(taskAgentRoles).map(([id, role]) => id + '（' + role.label + '）').join('、') + ' 中选择每个步骤的 Agent。',
        '当前专业 Agent 仅处理文本，所有 grant 数组必须为空。需要读取本地资料时请让用户在对话中补充所需的文本。步骤目标须携带执行所需的信息，依赖步骤的文本成果会作为交接传入。',
        '根据最新消息修订已有方案。你处于规划阶段，不能读取本地文件、执行命令或声称已经交付。',
      ].join('\n')],
      ['human', JSON.stringify({
        goal, hasWorkspace, currentPlan, messages: messages.map(({ role, text }) => ({ role, text })),
      })],
    ])
    const sanitized: unknown = JSON.parse(JSON.stringify(result, (_key, value: unknown) =>
      typeof value === 'string' ? redact(value) : value))
    return parsePlanningResult(sanitized)
  }
}
