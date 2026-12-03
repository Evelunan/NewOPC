import { resolve } from 'node:path'

export interface ServerConfig {
  baseUrl: string
  apiKey: string
  modelName: string
  dataDir: string
  port: number
}

export class ConfigError extends Error {}

export function loadConfig(env: NodeJS.ProcessEnv): ServerConfig {
  function required(key: string) {
    const value = env[key]?.trim()
    if (!value) throw new ConfigError('请配置 ' + key)
    return value
  }
  const baseUrl = required('BASE_URL')
  const apiKey = required('API_KEY')
  const modelName = required('MODEL_NAME')
  const url = URL.parse(baseUrl)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new ConfigError('请检查 BASE_URL 的 HTTP 地址格式')
  }
  const value = env.PORT ?? '4315'
  const port = Number(value)
  if (!/^\d+$/.test(value) || port > 65535) throw new ConfigError('请将 PORT 设置为 0 到 65535 的整数')
  return { baseUrl, apiKey, modelName, port, dataDir: resolve(env.DATA_DIR || '.workbench') }
}

export function publicConfig(config: ServerConfig) {
  return { modelName: config.modelName }
}
