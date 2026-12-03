import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { randomUUID } from 'node:crypto'
import { Annotation, Command, END, interrupt, START, StateGraph } from '@langchain/langgraph'
import { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite'
import { ChatOpenAI } from '@langchain/openai'
import { tool } from '@langchain/core/tools'
import { CompositeBackend, createDeepAgent, FilesystemBackend, registerHarnessProfile, StateBackend } from 'deepagents'
import { z } from 'zod'
import { createProbeModel } from './probe-model'
import { loadConfig } from '../src/server/config'

// Only synthetic prompts and an empty, disposable workspace reach the relay.
async function check(label: string, run: () => Promise<void>) {
  try {
    await run()
    console.log(label, 'PASS')
  } catch (error) {
    const status = (error as { status?: number })?.status
    const category = Number.isInteger(status) ? 'HTTP ' + status :
      error instanceof assert.AssertionError ? 'assertion' : 'runtime'
    console.error(label, 'FAIL', category)
    process.exitCode = 1
  }
}

async function probeAgent(root: string, model: ChatOpenAI) {
  let calls = 0
  const ping = tool(({ value }) => { calls++; return value }, {
    name: 'probe_ping', description: 'Echo a synthetic probe value', schema: z.object({ value: z.literal('ok') }),
  })
  const workspace = await mkdtemp(join(root, 'workspace-'))
  const backend = new CompositeBackend(new StateBackend(), {
    '/workspace/': new FilesystemBackend({ rootDir: workspace, virtualMode: true }),
  })
  registerHarnessProfile('openai', {
    generalPurposeSubagent: { enabled: false }, excludedTools: ['execute'],
  })
  const agent = createDeepAgent({
    model, backend,
    subagents: ['design', 'development', 'test'].map(name => ({
      name, description: name + ' specialist', systemPrompt: 'Carry out the given task with your tools.',
      tools: name === 'test' ? [ping] : [],
    })),
  })
  const result = await agent.invoke({ messages: [{ role: 'user', content:
    'Delegate to the test specialist using task. Ask it to call probe_ping with value ok exactly once. ' +
    'Then use write_file yourself to write exactly verified to /workspace/proof.txt. Finish.' }] },
    { recursionLimit: 18, signal: AbortSignal.timeout(120000) })
  assert.ok(result.messages.some(m => 'tool_calls' in m && Array.isArray(m.tool_calls) &&
    m.tool_calls.some(call => call.name === 'task' && call.args.subagent_type === 'test')))
  assert.equal(calls, 1)
  assert.equal((await readFile(join(workspace, 'proof.txt'), 'utf8')).trim(), 'verified')
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'opc-sdk-'))
  try {
    await check('SQLite interrupt + reopen + resume', async () => {
      const state = Annotation.Root({ decision: Annotation<string> })
      const graph = new StateGraph(state)
        .addNode('approval', () => ({ decision: interrupt('approve?') }))
        .addEdge(START, 'approval').addEdge('approval', END)
      const config = { configurable: { thread_id: randomUUID() } }
      const path = join(root, 'graph.sqlite')
      let saver = SqliteSaver.fromConnString(path)
      try {
        const first = graph.compile({ checkpointer: saver })
        await first.invoke({ decision: 'pending' }, config)
        assert.deepEqual((await first.getState(config)).next, ['approval'])
      } finally { saver.db.close() }
      saver = SqliteSaver.fromConnString(path)
      try {
        const second = graph.compile({ checkpointer: saver })
        const result = await second.invoke(new Command({ resume: 'approved' }), config)
        assert.equal(result.decision, 'approved')
      } finally { saver.db.close() }
    })

    await check('Deep Agents local delegation + tool + filesystem', () => probeAgent(root, createProbeModel()))
    if (process.argv.includes('--local-only')) return
    const config = loadConfig({ ...process.env, ...parseEnv(await readFile('.env', 'utf8')) })
    const model = new ChatOpenAI({
      model: config.modelName, apiKey: config.apiKey,
      configuration: { baseURL: config.baseUrl }, useResponsesApi: false,
      maxRetries: 0, timeout: 60000,
    })
    await check('ChatOpenAI invoke', async () => {
      assert.ok((await model.invoke('Reply only with OK')).text.trim())
    })
    await check('ChatOpenAI stream', async () => {
      let text = ''
      for await (const chunk of await model.stream('Reply only with OK')) text += chunk.text
      assert.ok(text.trim())
    })
    await check('ChatOpenAI forced tool', async () => {
      const response = await model.bindTools([{ name: 'probe_ping', description: 'Echo a probe value', schema: z.object({ value: z.literal('ok') }) }], { tool_choice: 'probe_ping' }).invoke('Call probe_ping with ok')
      const call = response.tool_calls?.[0]
      assert.equal(call?.name, 'probe_ping')
      assert.equal(call.args.value, 'ok')
      assert.ok(call.id)
    })
    await check('Deep Agents relay delegation + tool + filesystem', () => probeAgent(root, model))
  } finally { await rm(root, { recursive: true, force: true }) }
}
main().catch(() => { console.error('SDK probe FAIL configuration or setup'); process.exitCode = 1 })
