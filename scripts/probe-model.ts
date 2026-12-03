import assert from 'node:assert/strict'
import { ChatOpenAI } from '@langchain/openai'

/** Exercise SDK tool dispatch without contacting a relay or opening the real configuration. */
export function createProbeModel() {
  const sequence = [
    { name: 'task', args: { subagent_type: 'test', description: 'Call probe_ping with ok' } },
    { name: 'probe_ping', args: { value: 'ok' } },
    null,
    { name: 'write_file', args: { file_path: '/workspace/proof.txt', content: 'verified' } },
    null,
  ]
  let step = 0
  return new ChatOpenAI({
    model: 'workbench-fixture', apiKey: 'fixture-only', maxRetries: 0,
    configuration: {
      baseURL: 'https://fixture.invalid/v1',
      fetch: async (_input, init) => {
        const request = JSON.parse(String(init?.body)) as {
          tools: { function: { name: string; parameters: unknown } }[]
        }
        const tools = request.tools.map(t => t.function)
        assert.ok(!tools.some(t => t.name === 'execute'))
        if (!step) {
          const task = tools.find(t => t.name === 'task')
          const parameters = JSON.stringify(task?.parameters)
          for (const role of ['design', 'development', 'test']) assert.ok(parameters.includes(role))
          assert.ok(!parameters.includes('general-purpose'))
        }
        assert.ok(step < sequence.length)
        const call = sequence[step++]
        if (call) assert.ok(tools.some(t => t.name === call.name))
        const message = call ? {
          role: 'assistant', content: null,
          tool_calls: [{ id: 'call_' + step, type: 'function', function: {
            name: call.name, arguments: JSON.stringify(call.args),
          } }],
        } : { role: 'assistant', content: 'done' }
        return Response.json({
          id: 'completion_' + step, object: 'chat.completion', created: 1, model: 'workbench-fixture',
          choices: [{ index: 0, message, finish_reason: call ? 'tool_calls' : 'stop' }],
        })
      },
    },
  })
}
