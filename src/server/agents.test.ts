import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChatOpenAI } from '@langchain/openai'
import { RunControl, isGraphDrained } from '@langchain/langgraph'
import { expect, it } from 'vitest'
import { createAgents } from './agents'
import { openDatabase } from './db'
import { createRunner } from './runner'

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
