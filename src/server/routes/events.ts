import type { ServerResponse } from 'node:http'
import type { FastifyInstance } from 'fastify'
import type { createEventStore } from '../projects/events'
import type { ActivityEvent } from '../../shared/types'
import { parseEventCursor } from './validation'

export interface EventRouteDependencies {
  events: ReturnType<typeof createEventStore>
  requireRound: (id: string) => void
}

export function registerEventRoutes(app: FastifyInstance, deps: EventRouteDependencies): void {
  const streams = new Set<ServerResponse>()
  app.addHook('preClose', async () => {
    for (const stream of streams) stream.end()
  })

  app.get<{ Params: { id: string }; Querystring: { after?: string } }>('/api/rounds/:id/events', async req => {
    deps.requireRound(req.params.id)
    return deps.events.listEvents(req.params.id, parseEventCursor(req.query.after))
  })
  app.get<{ Params: { id: string }; Querystring: { after?: string } }>('/api/rounds/:id/stream', async (req, reply) => {
    const roundId = req.params.id
    deps.requireRound(roundId)
    let cursor = parseEventCursor(req.headers['last-event-id'] ?? req.query.after)
    reply.hijack()
    const stream = reply.raw
    streams.add(stream)
    stream.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Cross-Origin-Resource-Policy': 'same-origin',
    })
    stream.write('retry: 1000\n\n')
    function send(event: ActivityEvent) {
      if (event.id <= cursor || stream.destroyed || stream.writableEnded) return
      cursor = event.id
      if (!stream.write('id: ' + event.id + '\ndata: ' + JSON.stringify(event) + '\n\n')) stream.destroy()
    }
    const unsubscribe = deps.events.subscribe(roundId, send)
    const heartbeat = setInterval(() => {
      if (!stream.write(': heartbeat\n\n')) stream.destroy()
    }, 15000)
    stream.once('close', () => {
      clearInterval(heartbeat)
      unsubscribe()
      streams.delete(stream)
    })
    for (const event of deps.events.listEvents(roundId, cursor)) send(event)
  })
}
