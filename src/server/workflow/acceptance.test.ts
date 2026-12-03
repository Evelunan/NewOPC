import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createAcceptance } from './acceptance'
import { openDatabase } from '../db'
import { createProjectStore } from '../projects/store'
import { createProposalStore } from '../projects/proposals'

it('只验收待验收轮次，下一轮保留历史但独立批准与检查点', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'opc-acceptance-'))
  const root = join(temp, 'notes')
  await mkdir(root)
  const db = openDatabase(':memory:')
  try {
    const projects = createProjectStore(db)
    const { project, round } = await projects.createProject({ root, name: 'Notes', idea: 'Keep notes' })
    const acceptance = createAcceptance(db)
    const proposals = createProposalStore(db)
    expect(() => acceptance.acceptRound(round.id)).toThrow()
    expect(() => acceptance.startNextRound(project.id, 'Add tags')).toThrow()
    proposals.approveProposal(round.id, proposals.saveProposal(round.id, 'Notes plan').version)
    db.prepare("UPDATE rounds SET stage = 'awaiting_acceptance' WHERE id = ?").run(round.id)
    expect(acceptance.acceptRound(round.id).stage).toBe('complete')
    const next = acceptance.startNextRound(project.id, 'Add tags')
    expect(next.threadId).not.toBe(round.threadId)
    expect(next.approvedVersion).toBeNull()
    expect(acceptance.previousApproved(next.id)?.markdown).toBe('Notes plan')
    expect(projects.listRounds(project.id).map(item => item.id)).toEqual([next.id, round.id])
    expect(() => acceptance.startNextRound(project.id, 'Duplicate')).toThrow()
  } finally { db.close(); await rm(temp, { recursive: true, force: true }) }
})
