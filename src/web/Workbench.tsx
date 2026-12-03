import { useEffect, useState } from 'react'
import type { ActivityEvent, ChatMessage, DeliverySummary, Project, Proposal, Round } from '../shared/types'
import { api, stageLabel } from './api'
import { Chat } from './Chat'
import { Preview } from './Preview'
import { ProposalPanel } from './Proposal'
import { Results } from './Results'
import { TaskBoard } from './TaskBoard'

type RoundView = {
  round: Round
  rounds: Round[]
  proposal?: Proposal
  messages: ChatMessage[]
  result: DeliverySummary
  preview: { ready: boolean; url: string | null }
}

async function loadView(projectId: string, id: string): Promise<RoundView | null> {
  const [rounds, proposals, messages, result, preview] = await Promise.all([
    api.listRounds(projectId), api.proposals(id), api.messages(id), api.delivery(id), api.preview(id),
  ])
  const round = rounds.find(item => item.id === id)
  return round ? { round, rounds, proposal: proposals.find(item => item.version === round.proposalVersion),
    messages, result, preview } : null
}

export function Workbench({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<Project>()
  const [view, setView] = useState<RoundView | null>(null)
  const [events, setEvents] = useState<ActivityEvent[]>([])
  const [status, setStatus] = useState('正在连接…')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [nextIdea, setNextIdea] = useState('')
  const selectedRound = new URLSearchParams(location.search).get('round')
  const roundUrl = (id: string) => '?project=' + encodeURIComponent(projectId) + '&round=' + encodeURIComponent(id)
  useEffect(() => {
    let active = true
    let stream: EventSource | undefined
    let refreshTimer: number | undefined
    let refreshId = 0
    async function refresh(id: string) {
      const ticket = ++refreshId
      try {
        const next = await loadView(projectId, id)
        if (active && refreshId === ticket) setView(next)
      } catch (error) {
        if (active && refreshId === ticket) setError((error as Error).message)
      }
    }
    async function connect() {
      try {
        const [currentProject, rounds] = await Promise.all([
          api.getProject(projectId), api.listRounds(projectId),
        ])
        const round = (selectedRound && rounds.find(item => item.id === selectedRound)) || rounds[0]
        if (!active) return
        setProject(currentProject)
        if (!round) {
          setStatus('暂无轮次')
          return
        }
        stream = new EventSource('/api/rounds/' + round.id + '/stream')
        stream.onopen = () => { setStatus('实时更新已连接'); void refresh(round.id) }
        stream.onerror = () => setStatus('连接中断，正在重连…')
        stream.onmessage = ({ data }) => {
          const event = JSON.parse(data) as ActivityEvent
          setEvents(current => current.some(item => item.id === event.id) ? current : [...current, event])
          window.clearTimeout(refreshTimer)
          refreshTimer = window.setTimeout(() => void refresh(round.id), 60)
        }
        await refresh(round.id)
      } catch (error) {
        if (active) setError((error as Error).message)
      }
    }
    void connect()
    return () => { active = false; stream?.close(); window.clearTimeout(refreshTimer) }
  }, [projectId, selectedRound])

  async function action(run: () => Promise<unknown>) {
    setError('')
    setBusy(true)
    try {
      await run()
      return true
    } catch (error) {
      setError((error as Error).message)
      return false
    } finally { setBusy(false) }
  }

  const round = view?.round
  const correction = round && !['clarifying', 'awaiting_approval'].includes(round.stage)
  return <main className="workspace">
    <nav aria-label="项目导航"><a href="/">返回项目</a></nav>
    {error && <p role="alert" className="error">{error}</p>}
    {project && <header className="paper workspace-head">
      <div><h1>{project.name}</h1><p className="path">{project.root}</p></div>
      {round && <span className="stage">{stageLabel[round.stage]}</span>}
    </header>}
    {view && round && <>
      {view.rounds.length > 1 && <nav aria-label="开发轮次" className="toolbar">
        {[...view.rounds].reverse().map((item, index) => <a key={item.id} href={roundUrl(item.id)}
          aria-current={item.id === round.id ? 'page' : undefined}>第 {index + 1} 轮</a>)}
      </nav>}
      <div className="workspace-columns">
        <div className="workspace-stack">
          <p className="muted">工作台会将消息和处理任务所需的项目上下文发送给你配置的模型服务。</p>
          <Chat messages={view.messages} busy={busy} correction={!!correction}
            disabled={round.stage === 'complete' || round.runState === 'pausing'}
            send={text => action(() => api.send(round.id, text, !!correction))} />
          <ProposalPanel round={round} proposal={view.proposal} busy={busy}
            approve={version => { void action(() => api.approve(round.id, version)) }} />
        </div>
        <div className="workspace-stack">
          <TaskBoard events={events} runState={round.runState} />
          {round.stage !== 'complete' && round.runState !== 'pausing' && <div className="toolbar">
            {round.runState === 'active' && correction &&
              <button onClick={() => void action(() => api.pause(round.id))} disabled={busy && !correction}>暂停</button>}
            {['paused', 'needs_user'].includes(round.runState) &&
              <button onClick={() => void action(() => api.resume(round.id))} disabled={busy}>继续</button>}
          </div>}
          <Results result={view.result} getOutput={id => api.output(round.id, id)} />
          {['awaiting_acceptance', 'complete'].includes(round.stage) && <section className="paper">
            <h2>本机预览</h2>
            <Preview {...view.preview} />
            {view.preview.ready ?
              <button onClick={() => void action(() => api.stopPreview(round.id))} disabled={busy}>关闭预览</button> :
              <button onClick={() => void action(() => api.startPreview(round.id))} disabled={busy || round.runState !== 'active'}>启动预览</button>}
          </section>}
          {round.stage === 'awaiting_acceptance' && <section className="paper">
            <h2>本轮验收</h2>
            <button className="primary" disabled={busy || round.runState !== 'active'}
              onClick={() => void action(() => api.accept(round.id))}>确认本轮验收</button>
          </section>}
          {round.stage === 'complete' && view.rounds[0]?.id === round.id && <section className="paper">
            <h2>下一轮开发</h2>
            <form onSubmit={event => {
              event.preventDefault()
              void action(async () => { location.assign(roundUrl((await api.startNextRound(projectId, nextIdea)).id)) })
            }}>
              <label htmlFor="next-idea">下一轮想法</label>
              <textarea id="next-idea" required maxLength={10000} value={nextIdea} onChange={event => setNextIdea(event.target.value)} />
              <button className="primary" disabled={busy || !nextIdea.trim()}>开启下一轮</button>
            </form>
          </section>}
        </div>
      </div>
    </>}
    <section className="paper" aria-labelledby="activity-heading">
      <div className="activity-head"><h2 id="activity-heading">最近活动</h2><span role="status" className="muted">{status}</span></div>
      {events.length === 0 && <p className="muted">暂无活动记录。</p>}
      <ol className="activity-list">
        {[...events].reverse().map(event => <li key={event.id} data-event-id={event.id}>
          <span>{typeof event.payload.message === 'string' ? event.payload.message : event.kind}</span>
          <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString('zh-CN')}</time>
        </li>)}
      </ol>
    </section>
  </main>
}
