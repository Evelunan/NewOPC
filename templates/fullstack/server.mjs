import { createApp } from './app.mjs'
const app = createApp({ webRoot: 'dist' })
const previewToken = process.env.WORKBENCH_PREVIEW_TOKEN
app.addHook('onRequest', async (request, reply) => {
  const host = '127.0.0.1:' + request.raw.socket.localPort
  if (request.headers.host !== host ||
    (request.headers.origin && request.headers.origin !== 'http://' + host)) {
    return reply.code(403).send({ message: '请使用本机预览地址。' })
  }
  reply.header('X-Frame-Options', 'DENY')
})
app.get('/__workbench', async (request, reply) => {
  if (!previewToken || request.headers['x-workbench-preview'] !== previewToken) return reply.code(404).send()
  return reply.header('Cache-Control', 'no-store').send('ready')
})
const address = await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT ?? '4317') })
console.log(address)
