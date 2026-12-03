import type { Database } from 'better-sqlite3'
import type { Proposal } from '../../shared/types'
import { createProjectStore, ProjectError } from './store'

export function createProposalStore(db: Database) {
  const projects = createProjectStore(db)
  function requireRound(id: string) {
    const round = projects.getRound(id)
    if (!round) throw new ProjectError('ROUND_NOT_FOUND', '找不到此开发轮次。', 404)
    return round
  }
  function requireCurrentVersion(id: string, version: number) {
    const round = requireRound(id)
    if (version < 1 || version !== round.proposalVersion) {
      throw new ProjectError('STALE_PROPOSAL', 'STALE_PROPOSAL：方案版本已更新，请重新查看并批准。', 409)
    }
    if (round.stage !== 'awaiting_approval' && round.approvedVersion !== version) {
      throw new ProjectError('WRONG_STAGE', '当前轮次暂时不能批准方案。', 409)
    }
    return round
  }
  const saveProposal = db.transaction((id: string, markdown: string) => {
    const round = requireRound(id)
    if (round.stage === 'complete') throw new ProjectError('WRONG_STAGE', '此轮次已完成，请开启新一轮。', 409)
    const proposal = { roundId: id, version: round.proposalVersion + 1, markdown, createdAt: new Date().toISOString() }
    db.prepare('INSERT INTO proposals (round_id, version, markdown, created_at) VALUES (?, ?, ?, ?)')
      .run(id, proposal.version, proposal.markdown, proposal.createdAt)
    db.prepare("UPDATE rounds SET proposal_version = ?, approved_version = NULL, stage = 'awaiting_approval' WHERE id = ?")
      .run(proposal.version, id)
    return proposal
  }).immediate
  const approveProposal = db.transaction((id: string, version: number) => {
    const round = requireCurrentVersion(id, version)
    if (round.runState !== 'active') throw new ProjectError('RUN_INACTIVE', '请先恢复本轮，再批准方案。', 409)
    if (round.approvedVersion === version) return round
    db.prepare('INSERT INTO approvals (round_id, version, created_at) VALUES (?, ?, ?)')
      .run(id, version, new Date().toISOString())
    db.prepare("UPDATE rounds SET approved_version = ?, stage = 'planning' WHERE id = ?").run(version, id)
    return requireRound(id)
  }).immediate
  function assertApproved(id: string, version: number) {
    const round = requireRound(id)
    if (version < 1 || round.proposalVersion !== version || round.approvedVersion !== version) {
      throw new ProjectError('APPROVAL_REQUIRED', 'APPROVAL_REQUIRED：请先批准当前方案。', 409)
    }
  }
  return {
    saveProposal, approveProposal, assertApproved, requireRound, requireCurrentVersion,
    listProposals(id: string) {
      requireRound(id)
      return db.prepare<[string], Proposal>(`
        SELECT round_id AS roundId, version, markdown, created_at AS createdAt
        FROM proposals WHERE round_id = ? ORDER BY version
      `).all(id)
    },
  }
}
