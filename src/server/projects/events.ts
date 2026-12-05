import { EventEmitter } from 'node:events'
import type { Database } from 'better-sqlite3'
import type { ActivityEvent } from '../../shared/types'

const emitters = new WeakMap<Database, EventEmitter>()

export function createEventStore(db: Database) {
  let emitter = emitters.get(db)
  if (!emitter) {
    emitter = new EventEmitter().setMaxListeners(0)
    emitters.set(db, emitter)
  }
  const channel = emitter
  const insert = db.prepare(`
    INSERT INTO events (round_id, kind, payload, created_at) VALUES (?, ?, ?, ?)
  `)
  const select = db.prepare<[string, number], Omit<ActivityEvent, 'payload'> & { payload: string }>(`
    SELECT id, round_id AS roundId, kind, payload, created_at AS createdAt
    FROM events WHERE round_id = ? AND id > ? ORDER BY id
  `)
  function recordEvent(roundId: string, kind: string, payload: ActivityEvent['payload']): ActivityEvent {
    const createdAt = new Date().toISOString()
    const json = JSON.stringify(payload)
    const id = Number(insert.run(roundId, kind, json, createdAt).lastInsertRowid)
    return { id, roundId, kind, payload: JSON.parse(json), createdAt }
  }
  function publishEvent(event: ActivityEvent) {
    channel.emit(event.roundId, event)
  }
  return {
    recordEvent,
    publishEvent,
    appendEvent(roundId: string, kind: string, payload: ActivityEvent['payload']) {
      const event = recordEvent(roundId, kind, payload)
      publishEvent(event)
      return event
    },
    listEvents(roundId: string, afterId = 0): ActivityEvent[] {
      return select.all(roundId, afterId).map(row => ({ ...row, payload: JSON.parse(row.payload) }))
    },
    subscribe(roundId: string, listener: (event: ActivityEvent) => void) {
      channel.on(roundId, listener)
      return () => { channel.off(roundId, listener) }
    },
  }
}
