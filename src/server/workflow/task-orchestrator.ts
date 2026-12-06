import type { Database } from 'better-sqlite3'
import type { StepResult, TaskDelivery, TaskStep, TaskStepOutcome } from '../../shared/task'
import type { ActivityEvent } from '../../shared/types'
import { parseStepResult, type BuiltinAgent, type TaskSummarizer } from '../ai/task-agents'
import { createEventStore } from '../projects/events'
import { ProjectError } from '../projects/store'
import { createTaskStore } from '../projects/task-store'

export function createTaskOrchestrator(db: Database, { agents, summarize }: {
  agents: readonly BuiltinAgent[]; summarize?: TaskSummarizer
}) {
  const catalog = new Map(agents.map(agent => [agent.id, agent]))
  const tasks = createTaskStore(db)
  const events = createEventStore(db)
  const inFlight = new Map<string, Promise<void>>()
  const stop = new AbortController()
  const insert = db.prepare(`
    INSERT INTO task_steps (round_id, version, step_id, agent_id, status) VALUES (?, ?, ?, ?, 'pending')
    ON CONFLICT (round_id, version, step_id) DO NOTHING
  `)
  const update = db.prepare(`
    UPDATE task_steps SET status = ?, result = ?, reason = ?
    WHERE round_id = ? AND version = ? AND step_id = ? AND status = ?
  `)

  function requireApproved(id: string, version: number) {
    const task = tasks.getTask(id)
    const proposal = task.proposals.find(proposal => proposal.version === version)
    if (!proposal || task.proposalVersion !== version || task.approvedVersion !== version ||
      task.execution?.version !== version) {
      throw new ProjectError('APPROVAL_REQUIRED', '请先批准当前任务方案。', 409)
    }
    return { task, plan: proposal.plan }
  }

  const claim = db.transaction((id: string, version: number) => {
    const { task, plan } = requireApproved(id, version)
    const recorded: ActivityEvent[] = []
    if (stop.signal.aborted || task.delivery || task.runState !== 'active') return { recorded }
    for (const step of plan.steps) insert.run(id, version, step.id, step.agentId)
    const steps = tasks.listSteps(id, version)
    if (steps.some(step => step.status === 'running')) return { recorded }

    const outcomes = new Map(steps.map(step => [step.stepId, step]))
    // Walk to a fixed point because plans may list a dependent before its prerequisite.
    let changed: boolean
    do {
      changed = false
      for (const step of plan.steps) {
        const row = outcomes.get(step.id)!
        if (row.status !== 'pending') continue
        const blockers = step.dependsOn.filter(dep => ['failed', 'blocked'].includes(outcomes.get(dep)!.status))
        if (blockers.length === 0) continue
        const reason = '依赖步骤未完成：' + blockers.join('、')
        update.run('blocked', null, reason, id, version, step.id, 'pending')
        row.status = 'blocked'
        row.reason = reason
        recorded.push(events.recordEvent(id, 'task_step_blocked', { version, stepId: step.id, agentId: step.agentId, reason }))
        changed = true
      }
    } while (changed)

    const next = plan.steps.find(step => outcomes.get(step.id)?.status === 'pending' &&
      step.dependsOn.every(dep => outcomes.get(dep)?.status === 'completed'))
    if (next) {
      const handoff = [...new Set(next.dependsOn)].map(dep => outcomes.get(dep)!.result!)
      update.run('running', null, null, id, version, next.id, 'pending')
      db.prepare("UPDATE rounds SET stage = 'developing' WHERE id = ?").run(id)
      recorded.push(events.recordEvent(id, 'task_step_delegated', { version, stepId: next.id, agentId: next.agentId }))
      if (handoff.length) recorded.push(events.recordEvent(id, 'task_step_handoff', {
        version, stepId: next.id, agentId: next.agentId, fromStepIds: [...new Set(next.dependsOn)],
      }))
      return { recorded, job: { step: next, handoff } }
    }

    const completed = steps.filter(step => step.status === 'completed')
    const unfinished = steps.filter(step => step.status !== 'completed')
      .map(({ stepId, agentId, status, reason }) => ({ stepId, agentId, status, reason }))
    const delivery: TaskDelivery = {
      status: unfinished.length === 0 ? 'completed' : completed.length ? 'partial' : 'failed',
      summary: [
        '已完成 ' + completed.length + ' / ' + steps.length + ' 个步骤。',
        ...completed.map(step => step.stepId + '：' + step.result!.summary),
      ].join('\n'),
      outputs: completed.flatMap(step => step.result!.outputs.map(output =>
        ({ stepId: step.stepId, agentId: step.agentId, ...output }))),
      unfinished,
    }
    db.prepare('INSERT INTO task_deliveries (round_id, version, delivery) VALUES (?, ?, ?)')
      .run(id, version, JSON.stringify(delivery))
    db.prepare("UPDATE rounds SET stage = 'awaiting_acceptance', run_state = ? WHERE id = ?")
      .run(unfinished.length ? 'needs_user' : 'active', id)
    recorded.push(events.recordEvent(id, 'task_delivery_ready', { version, status: delivery.status }))
    return { recorded, finished: { goal: task.goal, delivery } }
  }).immediate

  const saveSummary = db.transaction((id: string, version: number, delivery: TaskDelivery) => {
    requireApproved(id, version)
    db.prepare('UPDATE task_deliveries SET delivery = ? WHERE round_id = ? AND version = ?')
      .run(JSON.stringify(delivery), id, version)
    return events.recordEvent(id, 'task_delivery_summarized', { version })
  }).immediate

  const settle = db.transaction((id: string, version: number, step: TaskStep, result: StepResult | null, reason: string | null) => {
    requireApproved(id, version)
    const status: TaskStepOutcome['status'] = result ? 'completed' : 'failed'
    const updated = update.run(status, result ? JSON.stringify(result) : null, reason, id, version, step.id, 'running')
    if (!updated.changes) return
    return events.recordEvent(id, result ? 'task_step_completed' : 'task_step_failed', {
      version, stepId: step.id, agentId: step.agentId, ...(reason ? { reason } : {}),
    })
  }).immediate

  async function run(id: string, version: number) {
    while (!stop.signal.aborted) {
      const { job, recorded, finished } = claim(id, version)
      recorded.forEach(events.publishEvent)
      if (finished && summarize) {
        const summary = await summarize({ ...finished, signal: stop.signal }).catch(() => '')
        if (summary.trim() && summary.length <= 10000 && !stop.signal.aborted) {
          events.publishEvent(saveSummary(id, version, { ...finished.delivery, summary: summary.trim() }))
        }
      }
      if (!job) return
      const { step, handoff } = job
      const agent = catalog.get(step.agentId)
      let result: StepResult | null = null
      let reason: string | null = null
      if (!agent) {
        reason = '方案指定的 Agent 未注册。'
      } else if (Object.values(step.grant).some(scope => scope.length > 0)) {
        reason = '当前专业 Agent 仅支持文本步骤，无法使用此步骤请求的工具。'
      } else {
        try {
          result = parseStepResult(await agent.run({ roundId: id, version, step, handoff, signal: stop.signal }))
        } catch {
          reason = stop.signal.aborted ? '工作台停止，步骤结果需要核查。' : 'Agent 执行失败或结果格式无效。'
        }
      }
      const event = settle(id, version, step, result, reason)
      if (event) events.publishEvent(event)
    }
  }

  return {
    runApproved(id: string, version: number) {
      const key = id + ':' + version
      const existing = inFlight.get(key)
      if (existing) return existing
      const execution = Promise.resolve().then(() => run(id, version)).finally(() => inFlight.delete(key))
      inFlight.set(key, execution)
      return execution
    },
    async close() {
      stop.abort()
      await Promise.allSettled(inFlight.values())
    },
  }
}
