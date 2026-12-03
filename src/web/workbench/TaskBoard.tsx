import type { ActivityEvent, RunState } from '../../shared/types'

const labels = { main: '主 Agent', design: '设计 Agent', development: '开发 Agent', test: '测试 Agent' }
const statuses: Record<string, string> = { running: '进行中', waiting: '等待补充', completed: '已完成', blocked: '受阻' }
const runLabels = { active: '运行状态正常', pausing: '正在暂停', paused: '已暂停', needs_user: '需要处理' }

export function TaskBoard({ events, runState }: { events: ActivityEvent[]; runState: RunState }) {
  const latest = new Map<string, ActivityEvent>()
  for (const event of events) {
    const { role } = event.payload
    if (event.kind === 'agent_status' && typeof role === 'string') latest.set(role, event)
  }
  return <section className="paper" aria-labelledby="task-heading">
    <div className="panel-heading"><h2 id="task-heading">任务进度</h2><span className="stage" data-state={runState}>{runLabels[runState]}</span></div>
    <ul className="task-list">
      {Object.entries(labels).map(([role, label]) => {
        const task = latest.get(role)?.payload
        const legacyClarification = task?.task === 'clarify' && task.message === '设计 Agent 需要进一步澄清'
        const taskLabel = task?.task === 'clarify' ? '需求澄清' : task?.task
        return <li key={role}>
          <strong>{label}</strong>
          <span className="task-status" data-task-state={legacyClarification ? 'waiting' : String(task?.status ?? '')}>{task ? statuses[legacyClarification ? 'waiting' : String(task.status)] ?? '待核查' : '未开始'}</span>
          {typeof taskLabel === 'string' && <p>{taskLabel}</p>}
          {typeof task?.message === 'string' && task.message !== task.task && <p className="muted">{task.message}</p>}
        </li>
      })}
    </ul>
  </section>
}
