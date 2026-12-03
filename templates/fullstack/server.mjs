import { createApp } from './app.mjs'
const app = createApp({ webRoot: 'dist' })
const address = await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT ?? '4317') })
console.log(address)
