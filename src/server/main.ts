import { buildApi } from './api'
import { ConfigError, loadConfig } from './config'

try {
  const config = loadConfig(process.env)
  const app = buildApi({ port: config.port, webRoot: 'dist/web' })
  const url = await app.listen({ host: '127.0.0.1', port: config.port })
  console.log('本地工作台已启动', url)
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => { void app.close() })
  }
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : '启动失败，请检查端口是否已被占用及工作台是否已构建。')
  process.exitCode = 1
}
