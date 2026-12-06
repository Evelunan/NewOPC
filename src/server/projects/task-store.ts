import { randomUUID } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import type { Database } from 'better-sqlite3'
import type { ChatMessage } from '../../shared/types'
import type { StepResult, TaskDelivery, TaskDetail, TaskExecution, TaskPlan, TaskProposal, TaskStepOutcome, TaskSummary } from '../../shared/task'
import { parsePlanningResult } from '../workflow/task-plan'
import { createEventStore } from './events'
import { createProposalStore } from './proposals'
import { directoryKey, ProjectError, resolveDirectory } from './store'

interface CreateTaskInput {
  goal: string
  workspace?: string
}

export function createTaskStore(db: Database) {
  const proposals = createProposalStore(db)
  const events = createEventStore(db)
  const summaryQuery = `
    SELECT r.id AS roundId, r.project_id AS projectId, r.idea AS goal, NULLIF(p.root, '') AS workspace,
      r.stage, r.run_state AS runState, r.proposal_version AS proposalVersion,
      r.approved_version AS approvedVersion, r.created_at AS createdAt
    FROM task_rounds t JOIN rounds r ON r.id = t.round_id JOIN projects p ON p.id = r.project_id
  `
  const list = db.prepare<[], TaskSummary>(summaryQuery + ' ORDER BY r.created_at DESC, r.rowid DESC')
  const selectTask = db.prepare<[string], TaskSummary>(summaryQuery + ' WHERE r.id = ?')
  const selectMessages = db.prepare<[string], ChatMessage>(`
    SELECT id, round_id AS roundId, role, text, created_at AS createdAt FROM messages WHERE round_id = ? ORDER BY id
  `)
  const selectProposals = db.prepare<[string], Omit<TaskProposal, 'plan'> & { details: string }>(`
    SELECT p.round_id AS roundId, p.version, p.markdown, p.created_at AS createdAt, t.details
    FROM task_plans t JOIN proposals p USING (round_id, version)
    WHERE t.round_id = ? ORDER BY p.version
  `)
  const selectExecution = db.prepare<[string, number], TaskExecution>(`
    SELECT round_id AS roundId, version, id AS executionId, created_at AS createdAt
    FROM task_executions WHERE round_id = ? AND version = ?
  `)
  const selectSteps = db.prepare<[string, number], Omit<TaskStepOutcome, 'result'> & { result: string | null }>(`
    SELECT step_id AS stepId, agent_id AS agentId, status, result, reason
    FROM task_steps WHERE round_id = ? AND version = ? ORDER BY rowid
  `)
  const selectDelivery = db.prepare<[string, number], { delivery: string }>(`
    SELECT delivery FROM task_deliveries WHERE round_id = ? AND version = ?
  `)
  function listSteps(id: string, version: number): TaskStepOutcome[] {
    return selectSteps.all(id, version).map(row => ({ ...row, result: row.result ? JSON.parse(row.result) as StepResult : null }))
  }

  function requireTask(id: string) {
    const task = selectTask.get(id)
    if (!task) throw new ProjectError('TASK_NOT_FOUND', '找不到此任务。', 404)
    return task
  }

  function getTask(id: string): TaskDetail {
    const task = requireTask(id)
    const version = task.approvedVersion
    const saved = version === null ? undefined : selectDelivery.get(id, version)
    return {
      ...task,
      messages: selectMessages.all(id),
      proposals: selectProposals.all(id).map(({ details, ...proposal }) => {
        const structure: Omit<TaskPlan, 'markdown'> = JSON.parse(details)
        return { ...proposal, plan: { ...structure, markdown: proposal.markdown } }
      }),
      execution: version === null ? null : selectExecution.get(id, version) ?? null,
      steps: version === null ? [] : listSteps(id, version),
      delivery: saved ? JSON.parse(saved.delivery) as TaskDelivery : null,
    }
  }

  const findProject = db.prepare<[string], { id: string }>('SELECT id FROM projects WHERE root_key = ?')
  const insertTask = db.transaction((goal: string, root: string | null) => {
    const now = new Date().toISOString()
    const newProjectId = randomUUID()
    // Text-only tasks live in SQLite and have no filesystem binding.
    const key = root === null ? 'managed:' + newProjectId : directoryKey(root)
    if (root !== null) {
      try {
        if (directoryKey(realpathSync(root)) !== key || !statSync(root).isDirectory()) {
          throw new ProjectError('DIRECTORY_INVALID', '请选择存在且可访问的文件夹。')
        }
      } catch {
        throw new ProjectError('DIRECTORY_INVALID', '请选择存在且可访问的文件夹。')
      }
    }
    const existing = findProject.get(key)
    const projectId = existing?.id ?? newProjectId
    if (!existing) {
      db.prepare('INSERT INTO projects (id, name, root, root_key, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(projectId, Array.from(goal).slice(0, 120).join(''), root ?? '', key, now)
    }
    const roundId = randomUUID()
    db.prepare('INSERT INTO rounds (id, project_id, thread_id, idea, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(roundId, projectId, randomUUID(), goal, now)
    db.prepare('INSERT INTO task_rounds (round_id) VALUES (?)').run(roundId)
    return { projectId, roundId }
  }).immediate

  const insertMessage = db.prepare('INSERT INTO messages (round_id, role, text, created_at) VALUES (?, ?, ?, ?)')
  function saveMessage(roundId: string, role: ChatMessage['role'], text: string): ChatMessage {
    const createdAt = new Date().toISOString()
    const id = Number(insertMessage.run(roundId, role, text, createdAt).lastInsertRowid)
    return { id, roundId, role, text, createdAt }
  }

  const startPlanning = db.transaction((id: string, text: string) => {
    const task = getTask(id)
    if ((task.stage !== 'clarifying' && task.stage !== 'awaiting_approval') || task.runState !== 'active') {
      throw new ProjectError('WRONG_STAGE', '当前轮次暂时不能修改方案。', 409)
    }
    db.prepare("UPDATE rounds SET stage = 'clarifying' WHERE id = ?").run(id)
    const user = saveMessage(id, 'user', text)
    const event = events.recordEvent(id, 'user_message', { messageId: user.id, message: '已收到你的消息' })
    return { task, user, event }
  }).immediate

  const latestMessage = db.prepare<[string], { id: number }>(
    'SELECT id FROM messages WHERE round_id = ? ORDER BY id DESC LIMIT 1',
  )
  const saveResult = db.transaction((id: string, messageId: number, input: unknown) => {
    const task = requireTask(id)
    if (task.stage !== 'clarifying' || latestMessage.get(id)?.id !== messageId) {
      throw new ProjectError('STALE_MESSAGE', '任务已收到更新的消息，请重新查看。', 409)
    }
    const result = parsePlanningResult(input)
    let proposal: TaskProposal | null = null
    if (result.kind === 'plan') {
      const { markdown, steps, checks } = result.plan
      proposal = { ...proposals.saveProposal(id, markdown), plan: result.plan }
      db.prepare('INSERT INTO task_plans (round_id, version, details) VALUES (?, ?, ?)')
        .run(id, proposal.version, JSON.stringify({ steps, checks }))
    }
    const assistant = saveMessage(id, 'assistant', result.text)
    const recorded = [events.recordEvent(id, 'assistant_message', { messageId: assistant.id, message: '主 Agent 已回复' })]
    if (proposal) {
      recorded.push(events.recordEvent(id, 'proposal_submitted', { version: proposal.version, message: '方案等待批准' }))
    }
    return { kind: result.kind, assistant, proposal, recorded }
  }).immediate

  const approveCurrent = db.transaction((id: string, version: number) => {
    requireTask(id)
    proposals.requireCurrentVersion(id, version)
    const existing = selectExecution.get(id, version)
    if (existing) return { execution: existing, event: null }
    proposals.approveProposal(id, version)
    const execution = { roundId: id, version, executionId: randomUUID(), createdAt: new Date().toISOString() }
    db.prepare('INSERT INTO task_executions (round_id, version, id, created_at) VALUES (?, ?, ?, ?)')
      .run(id, version, execution.executionId, execution.createdAt)
    const event = events.recordEvent(id, 'proposal_approved', { version, message: '已批准任务方案' })
    return { execution, event }
  }).immediate

  return {
    async createTask({ goal, workspace }: CreateTaskInput) {
      return insertTask(goal, workspace === undefined ? null : await resolveDirectory(workspace))
    },
    listTasks: () => list.all(),
    getTask: db.transaction(getTask),
    listSteps,
    requireTask,
    isGenericRound: (id: string) => selectTask.get(id) !== undefined,
    beginMessage(id: string, text: string) {
      const { task, user, event } = startPlanning(id, text)
      events.publishEvent(event)
      return {
        user,
        planning: {
          goal: task.goal, hasWorkspace: task.workspace !== null,
          messages: [...task.messages, user], currentPlan: task.proposals.at(-1)?.plan ?? null,
        },
      }
    },
    finishMessage(id: string, messageId: number, input: unknown) {
      const { recorded, ...result } = saveResult(id, messageId, input)
      recorded.forEach(events.publishEvent)
      return result
    },
    approve(id: string, version: number) {
      const { execution, event } = approveCurrent(id, version)
      if (event) events.publishEvent(event)
      return execution
    },
  }
}
