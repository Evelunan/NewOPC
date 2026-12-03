import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'

export function createApp({ filename, webRoot } = {}) {
  const db = new DatabaseSync(filename ?? 'app.sqlite')
  db.exec('CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL)')
  const app = Fastify()
  app.addHook('onClose', async () => db.close())
  const get = db.prepare('SELECT * FROM notes WHERE id = ?')
  const body = {
    type: 'object', required: ['title', 'content'],
    properties: { title: { type: 'string', minLength: 1, maxLength: 180 }, content: { type: 'string', maxLength: 20000 } },
  }
  const missing = reply => reply.code(404).send({ message: '找不到这条笔记' })
  app.get('/api/health', async () => ({ ok: true }))
  app.get('/api/notes', async () => db.prepare('SELECT * FROM notes ORDER BY id DESC').all())
  app.post('/api/notes', { schema: { body } }, async (req, reply) => {
    const { title, content } = req.body
    const result = db.prepare('INSERT INTO notes (title, content) VALUES (?, ?)').run(title, content)
    return reply.code(201).send(get.get(result.lastInsertRowid))
  })
  app.put('/api/notes/:id', { schema: { body } }, async (req, reply) => {
    const id = Number(req.params.id)
    const result = db.prepare('UPDATE notes SET title = ?, content = ? WHERE id = ?').run(req.body.title, req.body.content, id)
    return result.changes ? get.get(id) : missing(reply)
  })
  app.delete('/api/notes/:id', async (req, reply) => {
    const result = db.prepare('DELETE FROM notes WHERE id = ?').run(Number(req.params.id))
    return result.changes ? reply.code(204).send() : missing(reply)
  })
  if (webRoot) app.register(fastifyStatic, { root: resolve(webRoot) })
  return app
}
