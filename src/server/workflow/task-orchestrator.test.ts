import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatOpenAI } from '@langchain/openai'
import type { TaskStep } from '../../shared/task'
import { createTaskAgents, type BuiltinAgent } from '../ai/task-agents'
import { openDatabase } from '../db'
import { createTaskStore } from '../projects/task-store'
import { createTaskOrchestrator } from './task-orchestrator'

let db: ReturnType<typeof openDatabase>
let tasks: ReturnType<typeof createTaskStore>
beforeEach(() => {
  db = openDatabase(':memory:')
  tasks = createTaskStore(db)
})
afterEach(() => db.close())

function step(id: string, agentId: string, dependsOn: string[] = []): TaskStep {
  return {
    id, agentId, dependsOn, objective: id, expectedOutputs: [id],
    grant: { inputIds: [], readPaths: [], writePaths: [], operations: [] },
  }
}

async function plan(steps: TaskStep[], approved = true) {
  const { roundId } = await tasks.createTask({ goal: '整理合成纪要' })
  const { user } = tasks.beginMessage(roundId, '请给出方案')
  tasks.finishMessage(roundId, user.id, {
    kind: 'plan', text: '请确认',
    plan: { markdown: '# 方案', steps, checks: [{ id: 'check', label: '核对结果' }] },
  })
  if (approved) tasks.approve(roundId, 1)
  return roundId
}

function agent(id: string, run: BuiltinAgent['run']): BuiltinAgent {
  return { id, label: id, tools: [], run }
}

const extracted = { summary: '提取完成', outputs: [{ title: '行动项', text: '周五提交草稿' }] }
const verified = { summary: '核对完成', outputs: [{ title: '核对结果', text: '日期已核对' }] }

it('拒绝未批准执行，批准后单步只派给指定 Agent', async () => {
  const analysis = vi.fn(async () => extracted)
  const review = vi.fn(async () => verified)
  const run = createTaskOrchestrator(db, { agents: [agent('analysis', analysis), agent('verification', review)] })
  const id = await plan([step('extract', 'analysis')], false)
  await expect(run.runApproved(id, 1)).rejects.toMatchObject({ code: 'APPROVAL_REQUIRED' })
  expect(analysis).not.toHaveBeenCalled()
  tasks.approve(id, 1)
  await run.runApproved(id, 1)
  expect(analysis).toHaveBeenCalledTimes(1)
  expect(review).not.toHaveBeenCalled()
  expect(tasks.getTask(id).delivery).toMatchObject({ status: 'completed', unfinished: [] })
})

it('跨调度器重复领取只执行一次，后置 Agent 从数据库读取交接件', async () => {
  const id = await plan([step('extract', 'analysis'), step('review', 'verification', ['extract'])])
  let finish!: () => void
  let entered!: () => void
  const release = new Promise<void>(resolve => { finish = resolve })
  const started = new Promise<void>(resolve => { entered = resolve })
  const analysis = vi.fn(async () => { entered(); await release; return extracted })
  const review = vi.fn<BuiltinAgent['run']>(async input => {
    expect(tasks.getTask(id).steps).toContainEqual(expect.objectContaining({ stepId: 'extract', result: extracted }))
    expect(input.handoff).toEqual([extracted])
    return verified
  })
  const options = { agents: [agent('analysis', analysis), agent('verification', review)] }
  const first = createTaskOrchestrator(db, options).runApproved(id, 1)
  expect(await Promise.race([started.then(() => 'started'), first.then(() => 'finished')])).toBe('started')
  const duplicate = createTaskOrchestrator(db, options).runApproved(id, 1)
  finish()
  await Promise.all([first, duplicate])
  expect(analysis).toHaveBeenCalledTimes(1)
  expect(review).toHaveBeenCalledTimes(1)
  expect(tasks.getTask(id).delivery?.outputs).toEqual([
    { stepId: 'extract', agentId: 'analysis', ...extracted.outputs[0] },
    { stepId: 'review', agentId: 'verification', ...verified.outputs[0] },
  ])
  const events = db.prepare<[string], { kind: string }>(
    "SELECT kind FROM events WHERE round_id = ? AND kind LIKE 'task_%' ORDER BY id",
  ).all(id)
  expect(events.map(event => event.kind)).toEqual([
    'task_step_delegated', 'task_step_completed', 'task_step_delegated', 'task_step_handoff',
    'task_step_completed', 'task_delivery_ready',
  ])
})

it('失败步骤只阻塞依赖它的分支，独立成果仍交付，未知 Agent 不运行', async () => {
  const steps = [step('failure', 'analysis'), step('blocked', 'verification', ['failure']),
    step('unknown', 'missing'), step('independent', 'editing')]
  const id = await plan(steps)
  const review = vi.fn(async () => verified)
  const run = createTaskOrchestrator(db, { agents: [
    agent('analysis', async () => { throw new Error('synthetic-private-error') }),
    agent('verification', review),
    agent('editing', async () => extracted),
  ] })
  await run.runApproved(id, 1)
  expect(review).not.toHaveBeenCalled()
  const detail = tasks.getTask(id)
  expect(detail.steps.map(({ stepId, status }) => [stepId, status])).toEqual([
    ['failure', 'failed'], ['blocked', 'blocked'], ['unknown', 'failed'], ['independent', 'completed'],
  ])
  expect(detail.delivery).toMatchObject({
    status: 'partial', outputs: [{ stepId: 'independent', ...extracted.outputs[0] }],
    unfinished: [{ stepId: 'failure' }, { stepId: 'blocked' }, { stepId: 'unknown' }],
  })
  expect(JSON.stringify(detail)).not.toContain('synthetic-private-error')
})

it('已有方案要求文件工具时，文本 Agent 不执行该步骤', async () => {
  const fileStep = step('write', 'editing')
  fileStep.grant.writePaths = ['deliverable.txt']
  const id = await plan([fileStep])
  const edit = vi.fn(async () => extracted)
  await createTaskOrchestrator(db, { agents: [agent('editing', edit)] }).runApproved(id, 1)
  expect(edit).not.toHaveBeenCalled()
  expect(tasks.getTask(id).delivery).toMatchObject({
    status: 'failed', unfinished: [{ stepId: 'write', status: 'failed', reason: expect.stringContaining('工具') }],
  })
})

it('主 Agent 汇总已落库的成果，重复调度复用交付', async () => {
  const id = await plan([step('extract', 'analysis')])
  const summarize = vi.fn(async ({ delivery }: { delivery: import('../../shared/task').TaskDelivery }) => {
    expect(tasks.getTask(id).steps[0].result).toEqual(extracted)
    expect(delivery.outputs[0].text).toBe('周五提交草稿')
    return '纪要中的行动项已提取。'
  })
  const options = { agents: [agent('analysis', async () => extracted)], summarize }
  await Promise.all([
    createTaskOrchestrator(db, options).runApproved(id, 1),
    createTaskOrchestrator(db, options).runApproved(id, 1),
  ])
  expect(summarize).toHaveBeenCalledTimes(1)
  expect(tasks.getTask(id).delivery).toMatchObject({ status: 'completed', summary: '纪要中的行动项已提取。' })
})

it('主 Agent 汇总失败时，已保存的成果仍能交付', async () => {
  const id = await plan([step('extract', 'analysis')])
  const run = createTaskOrchestrator(db, {
    agents: [agent('analysis', async () => extracted)],
    summarize: async () => { throw new Error('synthetic model error') },
  })
  await run.runApproved(id, 1)
  expect(tasks.getTask(id).delivery).toMatchObject({
    status: 'completed', summary: expect.stringContaining(extracted.summary),
    outputs: [{ stepId: 'extract', ...extracted.outputs[0] }],
  })
})

it('实际模型适配器传入交接文本，校验并清理结构化结果', async () => {
  const toolName = 'report_task_step'
  let modelInput = ''
  const model = new ChatOpenAI({
    model: 'workbench-fixture', apiKey: 'fixture', maxRetries: 0,
    configuration: {
      baseURL: 'https://fixture.invalid/v1',
      fetch: async (_url, options) => {
        modelInput = String(options?.body)
        return Response.json({
          id: 'chat_fixture', object: 'chat.completion', model: 'workbench-fixture', created: 1,
          choices: [{ index: 0, finish_reason: 'tool_calls', message: {
            role: 'assistant', content: null, tool_calls: [{
              id: 'call_result', type: 'function', function: { name: toolName, arguments: JSON.stringify({
                summary: '核对完成', outputs: [{ title: '结果', text: '合成隐私值' }],
              }) },
            }],
          } }],
        })
      },
    },
  })
  const agents = createTaskAgents(model, value => value.replaceAll('合成隐私值', '[已隐藏]'))
  const verify = agents.find(candidate => candidate.id === 'verification')!
  const id = await plan([step('extract', 'analysis'), step('review', 'verification', ['extract'])])
  const orchestrator = createTaskOrchestrator(db, { agents: [agent('analysis', async () => extracted), verify] })
  await orchestrator.runApproved(id, 1)
  expect(JSON.parse(modelInput).tool_choice).toEqual({ type: 'function', function: { name: toolName } })
  expect(modelInput).toContain('周五提交草稿')
  expect(tasks.getTask(id).delivery?.outputs).toContainEqual({
    stepId: 'review', agentId: 'verification', title: '结果', text: '[已隐藏]',
  })
})
