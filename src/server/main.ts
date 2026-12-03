import { buildApi } from './api'
import { ConfigError, loadConfig } from './config'
import { join } from 'node:path'
import { openDatabase } from './db'
import { createModel } from './model'
import { createDesignAgent } from './agents'

try {
  const config = loadConfig(process.env)
  const db = openDatabase(join(config.dataDir, 'workbench.sqlite'))
  const app = buildApi({ port: config.port, webRoot: 'dist/web', db, design: createDesignAgent(createModel(config)) })
  app.addHook('onClose', async () => db.close())
  const url = await app.listen({ host: '127.0.0.1', port: config.port }).catch(async error => {
    await app.close()
    throw error
  })
  console.log('本地工作台已启动', url)
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => { void app.close() })
  }
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : '启动失败，请检查端口、数据目录权限及工作台构建结果。')
  process.exitCode = 1
}
