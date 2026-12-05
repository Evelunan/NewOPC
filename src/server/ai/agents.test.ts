import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChatOpenAI } from '@langchain/openai'
import { RunControl, isGraphDrained } from '@langchain/langgraph'
import { expect, it } from 'vitest'
import { createAgents, createChatAgent } from './agents'
import { openDatabase } from '../db'
import { createRunner } from '../runtime/runner'

it.each([false, true])('主 Agent 根据设计结果回复用户（不支持交付物：%s）', async unsupported => {
  const designReply = unsupported ? '当前 Web 项目流程无法单独交付纯文本文件。' : '谁会使用这个笔记应用？'
  const requests: Array<{ messages: Array<{ role: string; content: string }>; tool_choice?: unknown }> = []
  const model = new ChatOpenAI({
    model: 'workbench-fixture', apiKey: 'fixture',
    maxRetries: 0, configuration: {
      baseURL: 'https://fixture.invalid/v1',
      fetch: async (_url, options) => {
        const input = JSON.parse(String(options?.body)) as (typeof requests)[number]
        const step = requests.push(input)
        const message = step === 1 ? {
          role: 'assistant', content: null, tool_calls: [{
            id: 'delegate', type: 'function', function: { name: 'consult_design', arguments: '{}' },
          }],
        } : {
          role: 'assistant', content: step === 2
            ? JSON.stringify({ reply: designReply, proposal: null, unsupported })
            : '我先确认一下，谁会使用这个笔记应用？',
        }
        return Response.json({ id: 'chat_' + step, object: 'chat.completion', model: 'workbench-fixture', created: 1,
          choices: [{ index: 0, finish_reason: step === 1 ? 'tool_calls' : 'stop', message }] })
      },
    },
  })
  const statuses: string[] = []
  const result = await createChatAgent(model)({ idea: '记笔记', messages: [], currentProposal: null },
    status => statuses.push(status))
  if (unsupported) {
    expect(requests).toHaveLength(2)
    expect(result).toEqual({ reply: designReply, proposal: undefined })
    return
  }
  expect(requests).toHaveLength(3)
  expect(requests[0].tool_choice).toEqual({ type: 'function', function: { name: 'consult_design' } })
  expect(requests[2].messages.at(-1)).toMatchObject({ role: 'tool', content: expect.stringContaining('谁会使用') })
  expect(statuses).toEqual(['running', 'waiting'])
  expect(result).toEqual({ reply: '我先确认一下，谁会使用这个笔记应用？', proposal: undefined })
})

it('开发 Agent 使用真实受控工具声明，将文件写入批准的 Windows 项目目录', async () => {
  const root = await mkdtemp(join(tmpdir(), 'opc-agent-'))
  const db = openDatabase(':memory:')
  let requests = 0
  let approvals = 0
  const model = new ChatOpenAI({
    model: 'workbench-fixture', apiKey: 'fixture',
    maxRetries: 0, configuration: {
      baseURL: 'https://fixture.invalid/v1',
      fetch: async (_url, options) => {
        const input = JSON.parse(String(options?.body))
        const names = input.tools.map((tool: { function: { name: string } }) => tool.function.name)
        expect(names).toContain('run_project_operation')
        expect(names).toContain('write_file')
        expect(names).not.toContain('execute')
        expect(names).not.toContain('grep')
        const step = requests++
        const call = step < 5
        return Response.json({
          id: 'fixture_' + step, object: 'chat.completion', model: 'workbench-fixture', created: 1,
          choices: [{
            index: 0, finish_reason: call ? 'tool_calls' : 'stop',
            message: call ? {
              role: 'assistant', content: null, tool_calls: [{ id: 'call_' + step, type: 'function', function: {
                name: step === 0 ? 'write_file' : 'read_file',
                arguments: JSON.stringify(step === 0 ?
                  { file_path: '/workspace/fixture.txt', content: 'approved' } : { file_path: '/workspace/fixture.txt' }),
              } }],
            } : { role: 'assistant', content: 'Saved.' },
          }],
        })
      },
    },
  })
  try {
    const agents = createAgents(model, { root, roundId: 'fixture', runner: createRunner(db), assertApproved: () => { approvals++ } })
    const result = await agents.development.invoke({ taskId: 'fixture', instruction: 'Write and verify the fixture.', control: new RunControl() })
    expect(result.summary).toBe('Saved.')
    expect(await readFile(join(root, 'fixture.txt'), 'utf8')).toBe('approved')
    expect(approvals).toBeGreaterThan(0)
  } finally { db.close(); await rm(root, { recursive: true, force: true }) }
})

it('把排空请求传递给 Deep Agents 编译图，工具执行前到达边界', async () => {
  const control = new RunControl()
  let invoked = false
  const model = new ChatOpenAI({
    model: 'workbench-fixture', apiKey: 'fixture',
    maxRetries: 0, configuration: {
      baseURL: 'https://fixture.invalid/v1',
      fetch: async () => {
        invoked = true
        control.requestDrain('test pause')
        return Response.json({
          id: 'fixture', object: 'chat.completion', model: 'workbench-fixture', created: 1,
          choices: [{
            index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{
              id: 'read', type: 'function', function: { name: 'ls', arguments: '{"path":"/"}' },
            }] },
          }],
        })
      },
    },
  })
  const result = await createAgents(model).design.invoke({ taskId: 'pause', instruction: 'Pause', control })
    .catch(error => error)
  expect(invoked).toBe(true)
  expect(isGraphDrained(result)).toBe(true)
})
