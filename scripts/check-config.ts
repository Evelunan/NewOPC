import Database from 'better-sqlite3'
import { ConfigError, loadConfig } from '../src/server/config'

try {
  loadConfig(process.env)
  const db = new Database(':memory:')
  db.close()
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : '请选择支持本机 SQLite 组件的 Node.js 24 并运行 npm ci。')
  process.exitCode = 1
}
