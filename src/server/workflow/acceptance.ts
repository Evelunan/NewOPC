import { randomUUID } from 'node:crypto'
import type { Database } from 'better-sqlite3'
import type { Proposal } from '../../shared/types'
import { createEventStore } from '../projects/events'
import { createProjectStore, ProjectError } from '../projects/store'
import { createProposalStore } from '../projects/proposals'

export function createAcceptance(db: Database) {
  const projects = createProjectStore(db)
  const proposals = createProposalStore(db)
  const events = createEventStore(db)
  const markAccepted = db.transaction((id: string) => {
    const round = proposals.requireRound(id)
    if (round.stage === 'complete') return { round, changed: false }
    if (round.stage !== 'awaiting_acceptance' || round.runState !== 'active') {
      throw new ProjectError('WRONG_STAGE', '请等本轮进入待验收状态后再确认。', 409)
    }
    db.prepare("UPDATE rounds SET stage = 'complete' WHERE id = ?").run(id)
    return { round: proposals.requireRound(id), changed: true }
  }).immediate
  const nextRound = db.transaction((projectId: string, idea: string) => {
    if (!projects.getProject(projectId)) throw new ProjectError('PROJECT_NOT_FOUND', '找不到此项目。', 404)
    const [latest] = projects.listRounds(projectId)
    if (latest?.stage !== 'complete') {
      throw new ProjectError('ROUND_ACTIVE', '请先完成当前轮次。', 409)
    }
    const id = randomUUID()
    db.prepare('INSERT INTO rounds (id, project_id, thread_id, idea, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, projectId, randomUUID(), idea, new Date().toISOString())
    return proposals.requireRound(id)
  }).immediate
  return {
    acceptRound(id: string) {
      const { round, changed } = markAccepted(id)
      if (changed) events.appendEvent(id, 'round_accepted', { message: '你已确认本轮交付' })
      return round
    },
    startNextRound: nextRound,
    previousApproved(id: string) {
      return db.prepare<[string], Proposal>(`
        SELECT p.round_id AS roundId, p.version, p.markdown, p.created_at AS createdAt
        FROM rounds current
        JOIN v1_rounds previous ON previous.project_id = current.project_id
          AND previous.rowid < current.rowid AND previous.stage = 'complete'
        JOIN proposals p ON p.round_id = previous.id AND p.version = previous.approved_version
        WHERE current.id = ? ORDER BY previous.rowid DESC LIMIT 1
      `).get(id) ?? null
    },
  }
}
