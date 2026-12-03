import { describe, expect, it } from 'vitest'
import { loadConfig, publicConfig } from './config'

const fixture = { BASE_URL: 'https://relay.example/v1', API_KEY: 'fixture-only', MODEL_NAME: 'model', PORT: '0' }

describe('服务端配置', () => {
  it('读取显式模型和动态端口', () => {
    expect(loadConfig(fixture)).toMatchObject({ modelName: 'model', port: 0 })
  })
  it.each(['BASE_URL', 'API_KEY', 'MODEL_NAME'])('只报告缺失的变量 %s', key => {
    expect(() => loadConfig({ ...fixture, [key]: ' ' })).toThrow(new Error('请配置 ' + key))
  })
  it('公开配置只包含模型名称', () => {
    expect(publicConfig(loadConfig(fixture))).toEqual({ modelName: 'model' })
  })
})
