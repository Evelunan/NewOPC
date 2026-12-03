import type { Database } from 'better-sqlite3'
import type { ChatMessage } from '../../shared/types'
import type { ChatAgent, DesignStatus } from '../ai/agents'
import { createEventStore } from '../projects/events'
import { createProjectStore, ProjectError } from '../projects/store'
import { createProposalStore } from '../projects/proposals'
import { createWorkflow } from './approval'
import { createAcceptance } from './acceptance'
import { readdirSync } from 'node:fs'
import { requireWorkspaceRoot } from '../runtime/workspace'

export function createChat(db: Database, workflow: ReturnType<typeof createWorkflow>, chatAgent?: ChatAgent) {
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
      messageId: message.id, message: role === 'user' ? '已收到你的消息' : '主 Agent 已回复',
    })
    return message
  }
  function status(id: string, role: 'main' | 'design', state: DesignStatus, message: string) {
    events.appendEvent(id, 'agent_status', { role, task: '需求澄清', status: state, message })
  }
  return {
    listMessages(id: string) {
      proposals.requireRound(id)
      return list.all(id)
    },
    async sendUserMessage(id: string, text: string) {
      const round = proposals.requireRound(id)
      if (!chatAgent) throw new ProjectError('MODEL_NOT_CONFIGURED', '请检查工作台的模型配置后重试。', 503)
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
        status(id, 'main', 'running', '正在协调设计并准备回复')
        let result
        try {
          const previous = acceptance.previousApproved(id)
          const root = projects.getProject(round.projectId)?.root
          const existingFiles = previous && root ? readdirSync(requireWorkspaceRoot(root))
            .filter(name => !/^\.|^node_modules$|^dist$|\.sqlite(?:-|$)/i.test(name)).slice(0, 100) : undefined
          const designMessages: Record<DesignStatus, string> = {
            running: '正在梳理你的需求',
            waiting: '还需要补充需求',
            completed: '已整理出方案',
            blocked: '设计 Agent 未能完成本次任务',
          }
          result = await chatAgent({ idea, messages: list.all(id), currentProposal,
            previousApproved: previous?.markdown, existingFiles },
          state => status(id, 'design', state, designMessages[state]))
        } catch {
          const message = '模型没有完成回复。请检查模型连接，然后重新发送消息。'
          db.prepare("UPDATE rounds SET run_state = 'needs_user' WHERE id = ?").run(id)
          status(id, 'main', 'blocked', message)
          throw new ProjectError('MODEL_REQUEST_FAILED', message, 503)
        }
        const proposal = result.proposal ? await workflow.submitProposal(id, result.proposal) : null
        const assistant = save(id, 'assistant', result.reply)
        db.prepare("UPDATE rounds SET run_state = 'active' WHERE id = ?").run(id)
        status(id, 'main', proposal ? 'completed' : 'waiting', proposal ? '已提交方案供你确认' : '等待你回答澄清问题')
        return { user, assistant, proposal }
      } finally {
        busy.delete(id)
      }
    },
  }
}
