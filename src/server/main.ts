import { buildApi } from './api'
import { ConfigError, loadConfig } from './config'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { openDatabase } from './db'
import { createModel } from './ai/model'
import { createAgents, createChatAgent } from './ai/agents'
import { createRunner } from './runtime/runner'
import { createTaskPlanner } from './workflow/task-plan'
import { createTaskAgents, createTaskSummarizer } from './ai/task-agents'

try {
  const config = loadConfig(process.env)
  const db = openDatabase(join(config.dataDir, 'workbench.sqlite'))
  const model = createModel(config)
  const redact = (value: string) => value.replaceAll(config.apiKey, '[已隐藏]').replaceAll(config.baseUrl, '[已隐藏]')
  const runner = createRunner(db, { redact })
  const chatAgent = createChatAgent(model)
  const app = buildApi({
    port: config.port, webRoot: 'dist/web', db,
    chatAgent: async (input, report) => {
      const result = await chatAgent(input, report)
      return { reply: redact(result.reply), proposal: result.proposal && redact(result.proposal) }
    },
    development: { runner, agents: context => createAgents(model, context), redact },
    taskPlanner: createTaskPlanner(model, redact),
    taskAgents: createTaskAgents(model, redact),
    taskSummarizer: createTaskSummarizer(model, redact),
  })
  app.addHook('onClose', async () => db.close())
  const url = await app.listen({ host: '127.0.0.1', port: config.port }).catch(async error => {
    await app.close()
    throw error
  })
  console.log('本地工作台已启动', url)
  if (process.argv.includes('--open-browser') && process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
    const browser = spawn(join(systemRoot, 'System32/rundll32.exe'), ['url.dll,FileProtocolHandler', url], {
      stdio: 'ignore',
      env: { SystemRoot: systemRoot, USERPROFILE: process.env.USERPROFILE, LOCALAPPDATA: process.env.LOCALAPPDATA },
    })
    browser.on('error', () => console.error('无法自动打开浏览器，请使用上方地址。'))
    browser.unref()
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => { void app.close() })
  }
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : '启动失败，请检查端口、数据目录权限及工作台构建结果。')
  process.exitCode = 1
}
