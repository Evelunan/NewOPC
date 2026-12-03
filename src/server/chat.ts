import type { Database } from 'better-sqlite3'
import type { ChatMessage } from '../shared/types'
import type { DesignAgent } from './agents'
import { createEventStore } from './events'
import { createProjectStore, ProjectError } from './projects'
import { createProposalStore } from './proposals'
import { createWorkflow } from './workflow'
import { createAcceptance } from './acceptance'
import { readdirSync } from 'node:fs'
import { requireWorkspaceRoot } from './workspace'

export function createChat(db: Database, workflow: ReturnType<typeof createWorkflow>, design?: DesignAgent) {
  const projects = createProjectStore(db)
  const proposals = createProposalStore(db)
  const events = createEventStore(db)
  const acceptance = createAcceptance(db)
  const busy = new Set<string>()
  const insert = db.prepare('INSERT INTO messages (round_id, role, text, created_at) VALUES (?, ?, ?, ?)')
  const list = db.prepare<[string], ChatMessage>(`
    SELECT id, round_id AS roundId, role, text, created_at AS createdAt FROM messages WHERE round_id = ? ORDER BY id
  `)
  function save(id: string, role: ChatMessage['role'], text: string) {
    const createdAt = new Date().toISOString()
    const message = { id: Number(insert.run(id, role, text, createdAt).lastInsertRowid), roundId: id, role, text, createdAt }
    events.appendEvent(id, role === 'user' ? 'user_message' : 'assistant_message', {
      messageId: message.id, message: role === 'user' ? '已收到你的消息' : '设计 Agent 已回复',
    })
    return message
  }
  function status(id: string, state: 'running' | 'completed' | 'blocked', message: string) {
    events.appendEvent(id, 'agent_status', { role: 'design', task: 'clarify', status: state, message })
  }
  return {
    listMessages(id: string) {
      proposals.requireRound(id)
      return list.all(id)
    },
    async sendUserMessage(id: string, text: string) {
      const round = proposals.requireRound(id)
      if (!design) throw new ProjectError('MODEL_NOT_CONFIGURED', '请检查工作台的模型配置后重试。', 503)
      if (!['clarifying', 'awaiting_approval'].includes(round.stage) || ['pausing', 'paused'].includes(round.runState)) {
        throw new ProjectError('WRONG_STAGE', '当前轮次暂时不能修改设计。', 409)
      }
      if (busy.has(id)) throw new ProjectError('MESSAGE_IN_PROGRESS', '正在处理上一条消息，请稍等。', 409)
      busy.add(id)
      try {
        const idea = projects.getRoundIdea(id) ?? ''
        const currentProposal = proposals.listProposals(id).at(-1)?.markdown ?? null
        if (round.stage === 'awaiting_approval') {
          const revised = await workflow.resumeRound(id, { kind: 'revise', feedback: text })
          if (revised.stage !== 'clarifying') {
            throw new ProjectError('WRONG_STAGE', '方案已批准，请通过开发中的纠正入口提交修改。', 409)
          }
        }
        const user = save(id, 'user', text)
        status(id, 'running', '设计 Agent 正在梳理你的需求')
        let result
        try {
          const previous = acceptance.previousApproved(id)
          const root = projects.getProject(round.projectId)?.root
          const existingFiles = previous && root ? readdirSync(requireWorkspaceRoot(root))
            .filter(name => !/^\.|^node_modules$|^dist$|\.sqlite(?:-|$)/i.test(name)).slice(0, 100) : undefined
          result = await design({ idea, messages: list.all(id), currentProposal,
            previousApproved: previous?.markdown, existingFiles })
        } catch {
          const message = '模型没有完成回复。请检查模型连接，然后重新发送消息。'
          db.prepare("UPDATE rounds SET run_state = 'needs_user' WHERE id = ?").run(id)
          status(id, 'blocked', message)
          throw new ProjectError('MODEL_REQUEST_FAILED', message, 503)
        }
        const proposal = result.proposal ? await workflow.submitProposal(id, result.proposal) : null
        const assistant = save(id, 'assistant', result.reply)
        db.prepare("UPDATE rounds SET run_state = 'active' WHERE id = ?").run(id)
        status(id, 'completed', proposal ? '设计 Agent 已整理方案' : '设计 Agent 需要进一步澄清')
        return { user, assistant, proposal }
      } finally {
        busy.delete(id)
      }
    },
  }
}
