import { Annotation, Command, END, interrupt, START, StateGraph } from '@langchain/langgraph'
import { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite'
import type { Database } from 'better-sqlite3'
import type { Decision, Round } from '../../shared/types'
import { createProposalStore } from '../projects/proposals'
import { createEventStore } from '../projects/events'
import { ProjectError } from '../projects/store'

type PendingApproval = { roundId: string; version: number }
const state = Annotation.Root({
  roundId: Annotation<string>,
  version: Annotation<number>,
  decision: Annotation<Decision | null>,
})
const roundQueues = new WeakMap<Database, Map<string, Promise<unknown>>>()

export function createWorkflow(db: Database) {
  const proposals = createProposalStore(db)
  const events = createEventStore(db)
  const graph = new StateGraph(state)
    .addNode('approval', current => ({
      decision: interrupt<PendingApproval, Decision>({ roundId: current.roundId, version: current.version }),
    }))
    .addEdge(START, 'approval').addEdge('approval', END)
    .compile({ checkpointer: new SqliteSaver(db) })
  const queues = roundQueues.get(db) ?? new Map<string, Promise<unknown>>()
  roundQueues.set(db, queues)
  function serialize<T>(id: string, run: () => Promise<T>) {
    const operation = (queues.get(id) ?? Promise.resolve()).catch(() => {}).then(run)
    queues.set(id, operation)
    return operation.finally(() => {
      if (queues.get(id) === operation) queues.delete(id)
    })
  }
  const configFor = (round: Round) => ({ configurable: { thread_id: round.threadId } })
  async function prepareApproval(round: Round) {
    const config = configFor(round)
    const snapshot = await graph.getState(config)
    if (snapshot.values.version === round.proposalVersion) return snapshot
    if (snapshot.next.includes('approval')) {
      await graph.invoke(new Command({ resume: { kind: 'revise', feedback: '' } }), config)
    }
    await graph.invoke({ roundId: round.id, version: round.proposalVersion, decision: null }, config)
    return graph.getState(config)
  }
  return {
    submitProposal(id: string, markdown: string) {
      return serialize(id, async () => {
        const proposal = proposals.saveProposal(id, markdown)
        await prepareApproval(proposals.requireRound(id))
        events.appendEvent(id, 'proposal_ready', { version: proposal.version, message: '方案等待批准' })
        return proposal
      })
    },
    async getPendingApproval(id: string): Promise<PendingApproval | null> {
      const round = proposals.requireRound(id)
      if (round.stage !== 'awaiting_approval') return null
      const snapshot = await graph.getState(configFor(round))
      return snapshot.next.includes('approval') ?
        { roundId: id, version: snapshot.values.version } : null
    },
    reopenDesign(id: string) {
      return serialize(id, async () => {
        proposals.requireRound(id)
        db.prepare("UPDATE rounds SET stage = 'clarifying', approved_version = NULL WHERE id = ?").run(id)
      })
    },
    resumeRound(id: string, decision: Decision) {
      return serialize(id, async () => {
        const round = decision.kind === 'approve' ?
          proposals.requireCurrentVersion(id, decision.version) : proposals.requireRound(id)
        if (decision.kind === 'approve' && ['paused', 'pausing'].includes(round.runState)) {
          throw new ProjectError('RUN_INACTIVE', '请先恢复本轮，再批准方案。', 409)
        }
        if (round.stage !== 'awaiting_approval') return round
        let snapshot = await prepareApproval(round)
        if (!snapshot.next.includes('approval') && snapshot.values.decision?.kind !== decision.kind) {
          const config = configFor(round)
          await graph.invoke({ roundId: id, version: round.proposalVersion, decision: null }, config)
          snapshot = await graph.getState(config)
        }
        if (snapshot.next.includes('approval')) {
          await graph.invoke(new Command({ resume: decision }), configFor(round))
        }
        if (decision.kind === 'revise') {
          db.prepare("UPDATE rounds SET stage = 'clarifying', approved_version = NULL WHERE id = ?").run(id)
          events.appendEvent(id, 'proposal_revision_requested', { message: '已请求修改方案' })
          return proposals.requireRound(id)
        }
        const approved = proposals.approveProposal(id, decision.version)
        events.appendEvent(id, 'proposal_approved', { version: decision.version, message: '已批准方案' })
        return approved
      })
    },
  }
}
