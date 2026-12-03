import { useEffect, useState } from 'react'
import type { ActivityEvent, Project, Round } from '../shared/types'
import { api, stageLabel } from './api'

export function Workbench({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<Project>()
  const [round, setRound] = useState<Round>()
  const [events, setEvents] = useState<ActivityEvent[]>([])
  const [status, setStatus] = useState('正在连接…')
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    let stream: EventSource | undefined
    async function connect() {
      try {
        const [currentProject, [currentRound]] = await Promise.all([
          api.getProject(projectId), api.listRounds(projectId),
        ])
        if (!active) return
        setProject(currentProject)
        setRound(currentRound)
        if (!currentRound) {
          setStatus('暂无轮次')
          return
        }
        stream = new EventSource('/api/rounds/' + currentRound.id + '/stream')
        stream.onopen = () => setStatus('实时更新已连接')
        stream.onerror = () => setStatus('连接中断，正在重连…')
        stream.onmessage = ({ data }) => {
          const event = JSON.parse(data) as ActivityEvent
          setEvents(current => current.some(item => item.id === event.id) ? current : [...current, event])
          void api.listRounds(projectId).then(rounds => {
            if (active) setRound(rounds.find(item => item.id === currentRound.id))
          }).catch(() => {})
        }
      } catch (error) {
        if (active) setError((error as Error).message)
      }
    }
    void connect()
    return () => { active = false; stream?.close() }
  }, [projectId])
  return <main className="workspace">
    <nav aria-label="项目导航"><a href="/">返回项目</a></nav>
    {error && <p role="alert" className="error">{error}</p>}
    {project && <header className="paper workspace-head">
      <div><h1>{project.name}</h1><p className="path">{project.root}</p></div>
      {round && <span className="stage">{stageLabel[round.stage]}</span>}
    </header>}
    {project && <p className="muted">发送消息时，工作台会将消息和处理任务所需的项目上下文发送给你配置的模型服务。</p>}
    <section className="paper" aria-labelledby="activity-heading">
      <div className="activity-head"><h2 id="activity-heading">最近活动</h2><span role="status" className="muted">{status}</span></div>
      {events.length === 0 && <p className="muted">暂无活动记录。</p>}
      <ol className="activity-list" aria-live="polite">
        {[...events].reverse().map(event => <li key={event.id} data-event-id={event.id}>
          <span>{typeof event.payload.message === 'string' ? event.payload.message : event.kind}</span>
          <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString('zh-CN')}</time>
        </li>)}
      </ol>
    </section>
  </main>
}
