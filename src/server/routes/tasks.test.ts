import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChatOpenAI } from '@langchain/openai'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { buildApi } from '../api'
import { openDatabase } from '../db'
import { createRunner } from '../runtime/runner'
import { createTaskPlanner, type TaskPlanner } from '../workflow/task-plan'
import type { TaskDetail } from '../../shared/task'

const port = 4315
const headers = { host: '127.0.0.1:4315', 'x-workbench-token': 'fixture' }
const planFixture = (text: string) => ({
  kind: 'plan' as const,
  text: '请确认方案',
  plan: {
    markdown: '# 方案\n' + text,
    steps: [{
      id: 'summarize', agentId: 'analysis', objective: '整理行动项',
      dependsOn: [], expectedOutputs: ['行动项清单'],
      grant: { inputIds: [], readPaths: [], writePaths: [], operations: [] },
    }],
    checks: [{ id: 'source', label: '逐条核对出处', stepId: 'summarize' }],
  },
})
const planner: TaskPlanner = async ({ messages }) => planFixture(messages.at(-1)!.text)
let root: string
let db: ReturnType<typeof openDatabase>
let app: ReturnType<typeof buildApi>

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'opc-tasks-api-'))
  db = openDatabase(join(root, 'tasks.sqlite'))
  app = buildApi({ port, token: 'fixture', db, taskPlanner: planner })
})

afterEach(async () => {
  await app.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

function get(url: string) {
  return app.inject({ url, headers })
}

function post(url: string, payload?: object) {
  return app.inject({ method: 'POST', url, headers, payload })
}

async function createTask(goal = '整理行动项') {
  const response = await post('/api/tasks', { goal })
  expect(response.statusCode).toBe(201)
  return response.json<{ projectId: string; roundId: string }>()
}

it('无目录建档生成独立轮次，历史只返回通用任务', async () => {
  const first = await createTask()
  const second = await createTask('整理另一份材料')
  expect(second.roundId).not.toBe(first.roundId)
  expect(second.projectId).not.toBe(first.projectId)
  expect((await get('/api/tasks')).json().map((task: { roundId: string }) => task.roundId))
    .toEqual([second.roundId, first.roundId])
  expect((await get('/api/tasks/' + first.roundId)).json())
    .toMatchObject({ goal: '整理行动项', workspace: null, proposalVersion: 0, execution: null })
  expect((await get('/api/projects')).json()).toEqual([])
})

it('同一非空工作区复用已有项目，并且只给 V1 列出 V1 轮次', async () => {
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  const legacy = await post('/api/projects', { name: '旧项目', root: workspace, idea: '旧任务' })
  expect(legacy.statusCode).toBe(201)
  const { project, round } = legacy.json()
  const original = Buffer.from([0, 7, 255])
  await writeFile(join(workspace, 'keep.bin'), original)
  const created = await post('/api/tasks', { goal: '检查项目', workspace })
  expect(created.statusCode).toBe(201)
  const { projectId, roundId } = created.json()
  expect(projectId).toBe(project.id)
  const next = await post('/api/tasks', { goal: '检查项目第二次', workspace: workspace + '/.' })
  expect(next.json().projectId).toBe(projectId)
  expect(next.json().roundId).not.toBe(roundId)
  expect(await readFile(join(workspace, 'keep.bin'))).toEqual(original)
  expect((await get('/api/projects/' + projectId + '/rounds')).json()).toEqual([round])
  expect((await get('/api/tasks')).json()).not.toContainEqual(expect.objectContaining({ roundId: round.id }))
  expect((await get('/api/rounds/' + roundId + '/events')).statusCode).toBe(200)
  expect((await get('/api/tasks/' + round.id)).statusCode).toBe(404)
  expect((await post('/api/tasks/' + round.id + '/messages', { text: '跨入口' })).statusCode).toBe(404)
  expect((await post('/api/tasks/' + round.id + '/proposals/1/approve')).statusCode).toBe(404)
  expect((await post('/api/rounds/' + roundId + '/messages', { text: '跨入口' })).statusCode).toBe(404)
  expect((await post('/api/rounds/' + roundId + '/proposals/1/approve')).statusCode).toBe(404)
  expect((await post('/api/rounds/' + roundId + '/accept')).statusCode).toBe(404)
  db.prepare("UPDATE rounds SET stage = 'complete' WHERE id = ?").run(round.id)
  expect((await post('/api/projects/' + projectId + '/rounds', { idea: 'V1 下一轮' })).statusCode).toBe(201)
})

it('通用专用项目不能通过 V1 下一轮入口', async () => {
  const { projectId } = await createTask()
  expect((await get('/api/projects/' + projectId)).statusCode).toBe(404)
  expect((await post('/api/projects/' + projectId + '/rounds', { idea: '跨入口' })).statusCode).toBe(404)
})

it('拒绝无令牌的写入以及无效的任务输入', async () => {
  const rejected = await app.inject({
    method: 'POST', url: '/api/tasks', headers: { host: headers.host }, payload: { goal: '未授权' },
  })
  expect(rejected.statusCode).toBe(403)
  expect((await post('/api/tasks', { goal: '  ' })).statusCode).toBe(400)
  expect((await post('/api/tasks', { goal: '读取文件夹', workspace: 'relative/path' })).statusCode).toBe(400)
  expect((await get('/api/tasks')).json()).toEqual([])
})

it('保存方案历史，拒绝旧版批准，并为重复批准复用同一执行身份', async () => {
  const { roundId } = await createTask()
  const url = '/api/tasks/' + roundId
  for (const [index, text] of ['整理行动项', '加入原文出处'].entries()) {
    const message = await post(url + '/messages', { text })
    expect(message.statusCode).toBe(200)
    expect(message.json().proposal).toMatchObject({ version: index + 1, markdown: '# 方案\n' + text })
  }
  const detail = (await get(url)).json()
  expect(detail.proposals.map((proposal: { version: number }) => proposal.version)).toEqual([1, 2])
  expect(detail.proposals[1].plan.steps[0].id).toBe('summarize')
  expect(detail.execution).toBeNull()
  expect((await post(url + '/proposals/1/approve')).statusCode).toBe(409)
  expect((await get(url)).json().execution).toBeNull()
  const approvals = await Promise.all([
    post(url + '/proposals/2/approve'), post(url + '/proposals/2/approve'),
  ])
  expect(approvals.map(approval => approval.statusCode)).toEqual([200, 200])
  const execution = approvals[0].json()
  expect(execution).toMatchObject({ roundId, version: 2, executionId: expect.any(String) })
  expect(approvals[1].json()).toEqual(execution)
  expect((await get(url)).json()).toMatchObject({ approvedVersion: 2, execution })
  expect((await get('/api/rounds/' + roundId + '/events')).json()
    .filter((event: { kind: string }) => event.kind === 'proposal_approved')).toHaveLength(1)

  await app.close()
  db.close()
  db = openDatabase(join(root, 'tasks.sqlite'))
  app = buildApi({
    port, token: 'fixture', db, taskPlanner: planner,
    development: { runner: createRunner(db), agents: () => { throw new Error('V1 should not run') } },
  })
  expect((await get(url)).json()).toMatchObject({ runState: 'active', execution })
  expect((await post(url + '/proposals/2/approve')).json()).toEqual(execution)
})

it('正在修订的方案不可批准，澄清回复不会生成可批准记录', async () => {
  let release!: () => void
  let entered!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const waiting = new Promise<void>(resolve => { release = resolve })
  await app.close()
  app = buildApi({ port, token: 'fixture', db, taskPlanner: async ({ messages }) => {
    if (messages.length === 1) return planFixture('初稿')
    entered()
    await waiting
    return { kind: 'clarify', text: '缺少负责人时如何处理？' }
  } })
  const { roundId } = await createTask()
  const url = '/api/tasks/' + roundId
  expect((await post(url + '/messages', { text: '做清单' })).statusCode).toBe(200)
  const revision = post(url + '/messages', { text: '试着按负责人归类' })
  expect(await Promise.race([started.then(() => 'planning'), revision.then(() => 'finished')])).toBe('planning')
  try {
    expect((await post(url + '/proposals/1/approve')).statusCode).toBe(409)
    expect((await post(url + '/messages', { text: '重复发送' })).statusCode).toBe(409)
  } finally { release() }
  expect((await revision).json()).toMatchObject({ kind: 'clarify', proposal: null })
  expect((await get(url)).json()).toMatchObject({ stage: 'clarifying', execution: null })
})

it('模型适配器请求结构化回复，呈现直接回复与方案，并清理模型结果', async () => {
  const internal = 'synthetic-value'
  const outputs = [
    { kind: 'reply', text: '可以直接答复' },
    planFixture('引用 ' + internal),
  ]
  const requests: { messages: { content: string }[]; tool_choice: unknown }[] = []
  const model = new ChatOpenAI({
    model: 'workbench-fixture', apiKey: 'fixture', maxRetries: 0,
    configuration: {
      baseURL: 'https://fixture.invalid/v1',
      fetch: async (_url, options) => {
        requests.push(JSON.parse(String(options?.body)))
        return Response.json({
          id: 'chat_fixture', object: 'chat.completion', model: 'workbench-fixture', created: 1,
          choices: [{
            index: 0, finish_reason: 'tool_calls', message: {
              role: 'assistant', content: null, tool_calls: [{
                id: 'call_plan', type: 'function',
                function: { name: 'plan_workbench_task', arguments: JSON.stringify(outputs.shift()) },
              }],
            },
          }],
        })
      },
    },
  })
  await app.close()
  app = buildApi({
    port, token: 'fixture', db,
    taskPlanner: createTaskPlanner(model, value => value.replaceAll(internal, '[已隐藏]')),
  })
  const { roundId } = await createTask()
  const url = '/api/tasks/' + roundId
  const reply = await post(url + '/messages', { text: '能用中文吗？' })
  expect(reply.json()).toMatchObject({ kind: 'reply', proposal: null })
  const proposal = await post(url + '/messages', { text: '请给我一份方案' })
  expect(proposal.json()).toMatchObject({
    kind: 'plan', proposal: { version: 1, markdown: '# 方案\n引用 [已隐藏]' },
  })
  expect(requests[0].tool_choice).toEqual({ type: 'function', function: { name: 'plan_workbench_task' } })
  expect(requests[1].messages.at(-1)?.content).toContain('能用中文吗？')
  expect((await get(url)).body).not.toContain(internal)
})

it('只有批准才启动专业 Agent，GET 详情可看到最小交付', async () => {
  let calls = 0
  await app.close()
  app = buildApi({
    port, token: 'fixture', db,
    taskPlanner: async input => input.messages.length === 1 ? { kind: 'reply', text: '可以。' } : planFixture('开始分析'),
    taskAgents: [{
      id: 'analysis', label: '分析', tools: [],
      async run() {
        calls++
        return { summary: '整理完成', outputs: [{ title: '清单', text: '行动项一' }] }
      },
    }],
  })
  const { roundId } = await createTask()
  const url = '/api/tasks/' + roundId
  expect((await post(url + '/messages', { text: '能用中文吗？' })).json().kind).toBe('reply')
  expect((await post(url + '/messages', { text: '开始分析' })).json().kind).toBe('plan')
  expect(calls).toBe(0)
  expect((await post(url + '/proposals/1/approve')).statusCode).toBe(200)
  await expect.poll(async () => (await get(url)).json<TaskDetail>().delivery).toMatchObject({
    status: 'completed', outputs: [{ stepId: 'summarize', title: '清单', text: '行动项一' }],
  })
  expect((await post(url + '/proposals/1/approve')).statusCode).toBe(200)
  expect(calls).toBe(1)
})
