import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createApp } from './app.mjs'

it('creates, updates and deletes notes with persistence across server restarts', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'notes-test-'))
  const filename = join(temp, 'test.sqlite')
  let app = createApp({ filename })
  try {
    const created = await app.inject({ method: 'POST', url: '/api/notes', payload: { title: 'First', content: 'Text' } })
    expect(created.statusCode).toBe(201)
    const id = created.json().id
    await app.close()
    app = createApp({ filename })
    const list = await app.inject('/api/notes')
    expect(list.json()).toEqual([{ id, title: 'First', content: 'Text' }])
    const url = '/api/notes/' + id
    const edited = await app.inject({ method: 'PUT', url, payload: { title: 'Edited', content: 'New' } })
    expect(edited.json().title).toBe('Edited')
    expect((await app.inject({ method: 'DELETE', url })).statusCode).toBe(204)
    expect((await app.inject('/api/notes')).json()).toEqual([])
  } finally {
    await app.close()
    await rm(temp, { recursive: true, force: true })
  }
})
