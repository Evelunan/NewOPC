import { afterEach, beforeEach, expect, it } from 'vitest'
import { openDatabase } from '../db'
import { createTaskStore } from './task-store'
import type { TaskPlan } from '../../shared/task'

let db: ReturnType<typeof openDatabase>
beforeEach(() => { db = openDatabase(':memory:') })
afterEach(() => db.close())

function samplePlan(): TaskPlan {
  const first = {
    id: 'extract', agentId: 'analysis', objective: '提取行动项',
    dependsOn: [], expectedOutputs: ['待核对清单'],
    grant: { inputIds: [], readPaths: [], writePaths: [], operations: [] },
  }
  return {
    markdown: '# 整理方案',
    steps: [first, { ...first, id: 'review', agentId: 'verification', dependsOn: ['extract'] }],
    checks: [{ id: 'check-1', label: '可追溯到原文', stepId: 'review' }],
  }
}

it.each<{ label: string; alter: (plan: TaskPlan) => void }>([
  { label: '重复步骤', alter: plan => { plan.steps[1].id = 'extract' } },
  { label: '不存在的依赖', alter: plan => { plan.steps[1].dependsOn = ['missing'] } },
  { label: '循环依赖', alter: plan => { plan.steps[0].dependsOn = ['review'] } },
  { label: '空预期成果', alter: plan => { plan.steps[0].expectedOutputs = [' '] } },
  { label: '验收项引用不存在的步骤', alter: plan => { plan.checks[0].stepId = 'missing' } },
])('拒绝无效结构化方案：$label', async ({ alter }) => {
  const tasks = createTaskStore(db)
  const { roundId } = await tasks.createTask({ goal: '整理纪要' })
  const { user } = tasks.beginMessage(roundId, '希望有清单')
  const plan = samplePlan()
  alter(plan)
  expect(() => tasks.finishMessage(roundId, user.id, { kind: 'plan', text: '请确认', plan }))
    .toThrow(expect.objectContaining({ code: 'INVALID_TASK_PLAN' }))
  expect(tasks.getTask(roundId)).toMatchObject({ proposals: [], proposalVersion: 0, execution: null })
})

it.each([
  ['执行登记', 'task_executions', ''],
  ['批准事件', 'events', " WHEN NEW.kind = 'proposal_approved'"],
])('审批事务中%s失败时一起回滚，可以重试', async (_label, table, condition) => {
  const tasks = createTaskStore(db)
  const { roundId } = await tasks.createTask({ goal: '整理纪要' })
  const { user } = tasks.beginMessage(roundId, '开始规划')
  tasks.finishMessage(roundId, user.id, { kind: 'plan', text: '请确认', plan: samplePlan() })
  db.exec(`CREATE TRIGGER reject_task_run BEFORE INSERT ON ${table}${condition} BEGIN
    SELECT RAISE(ABORT, 'fixture insert rejected'); END;`)
  expect(() => tasks.approve(roundId, 1)).toThrow('fixture insert rejected')
  expect(tasks.getTask(roundId)).toMatchObject({
    stage: 'awaiting_approval', approvedVersion: null, execution: null,
  })
  db.exec('DROP TRIGGER reject_task_run')
  expect(tasks.approve(roundId, 1)).toMatchObject({ roundId, version: 1 })
})
