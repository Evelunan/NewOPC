import { afterAll, expect, it } from 'vitest'
import { buildApi } from './api'

const host = '127.0.0.1:4315'
const api = buildApi({ token: 'fixture-token', port: 4315 })
api.post('/api/example', async () => ({ ok: true }))
afterAll(() => api.close())

it('提供本机健康检查，拒绝外部来源和未绑定的 Host', async () => {
  expect((await api.inject({ url: '/api/health', headers: { host } })).json()).toEqual({ ok: true })
  for (const headers of [{ host, origin: 'http://example.test' }, { host: 'example.test' }]) {
    expect((await api.inject({ url: '/api/session', headers })).statusCode).toBe(403)
  }
})
it('同源客户端使用本次启动的令牌变更数据', async () => {
  const headers = { host, origin: 'http://' + host }
  const session = await api.inject({ url: '/api/session', headers })
  expect(session.headers['cache-control']).toContain('no-store')
  expect((await api.inject({ method: 'POST', url: '/api/example', headers })).statusCode).toBe(403)
  expect((await api.inject({ method: 'POST', url: '/api/example', headers: {
    ...headers, 'x-workbench-token': session.json().token,
  } })).statusCode).toBe(200)
})
