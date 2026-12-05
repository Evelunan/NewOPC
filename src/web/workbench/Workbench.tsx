import { useEffect, useRef, useState } from 'react'
import type { ActivityEvent, ChatMessage, DeliverySummary, Project, Proposal, Round } from '../../shared/types'
import { api, stageLabel } from '../api'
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

const steps = [
  { label: '需求澄清', stages: ['clarifying'] },
  { label: '确认方案', stages: ['awaiting_approval'] },
  { label: '开发', stages: ['planning', 'developing'] },
  { label: '测试', stages: ['testing'] },
  { label: '验收', stages: ['awaiting_acceptance', 'complete'] },
]
const panes = { chat: '对话', progress: '进度', results: '成果' } as const
type Pane = keyof typeof panes
const inactiveLabels = { pausing: '正在暂停', paused: '已暂停', needs_user: '需要处理' }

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
  const [pane, setPane] = useState<Pane>('chat')
  const resultsButton = useRef<HTMLButtonElement>(null)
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
  const waitingApproval = round?.stage === 'awaiting_approval'
  const canPreview = round && ['awaiting_acceptance', 'complete'].includes(round.stage)
  const currentStep = steps.findIndex(step => round && step.stages.includes(round.stage))
  const chronologicalRounds = view ? [...view.rounds].reverse() : []
  const showRunControl = round && round.stage !== 'complete' && (correction || round.runState !== 'active')
  const resume = round?.runState === 'paused' || round?.runState === 'needs_user'
  const controlDisabled = round?.runState === 'pausing' || (resume && busy)

  const progressPanel = round && <div className="workspace-stack" data-pane="progress" key="progress" id="workspace-progress">
    <TaskBoard events={events} runState={round.runState} />
    <details className="paper activity-panel">
      <summary>最近活动 <span className="muted">{events.length}</span></summary>
      <span role="status" className="muted connection-status">{status}</span>
      {events.length === 0 && <p className="muted">暂无活动记录。</p>}
      <ol className="activity-list">
        {[...events].reverse().map(event => <li key={event.id} data-event-id={event.id}>
          <span>{typeof event.payload.message === 'string' ? event.payload.message : event.kind}</span>
          <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString('zh-CN')}</time>
        </li>)}
      </ol>
    </details>
  </div>

  const resultsPanel = view && round && <div className="workspace-stack" data-pane="results" key="results" id="workspace-results">
    {waitingApproval && <ProposalPanel round={round} proposal={view.proposal} busy={busy}
      approve={version => { void action(() => api.approve(round.id, version)) }} />}
    {canPreview && <section className="paper preview-panel" aria-labelledby="preview-heading">
      <header className="panel-heading"><h2 id="preview-heading">{round.stage === 'complete' ? '本机预览' : '预览与验收'}</h2></header>
      <div className="preview-content">
        <p className="muted">预览会打开本轮生成的 Web 应用。生成的文件可在「交付结果」的文件改动中查看。</p>
        <Preview {...view.preview} />
        <div className="toolbar">
          {view.preview.ready ?
            <button onClick={() => void action(() => api.stopPreview(round.id))} disabled={busy}>关闭预览</button> :
            <button className="primary" onClick={() => void action(() => api.startPreview(round.id))}
              disabled={busy || round.runState !== 'active'}>启动预览</button>}
          {round.stage === 'awaiting_acceptance' && <button className={view.preview.ready ? 'primary' : undefined}
            disabled={busy || round.runState !== 'active'} onClick={() => void action(() => api.accept(round.id))}>确认本轮验收</button>}
        </div>
      </div>
    </section>}
    {(canPreview || view.result.tests.length > 0 || view.result.changedFiles.length > 0 ||
      view.result.commands.length > 0 || view.result.knownIssues.length > 0) &&
      <Results result={view.result} getOutput={id => api.output(round.id, id)} />}
    {round.stage === 'complete' && view.rounds[0]?.id === round.id && <section className="paper" aria-labelledby="next-heading">
      <header className="panel-heading"><h2 id="next-heading">下一轮开发</h2></header>
      <form onSubmit={event => {
        event.preventDefault()
        void action(async () => { location.assign(roundUrl((await api.startNextRound(projectId, nextIdea)).id)) })
      }}>
        <label htmlFor="next-idea">下一轮想法</label>
        <textarea id="next-idea" required maxLength={10000} value={nextIdea} onChange={event => setNextIdea(event.currentTarget.value)} />
        <button className="primary" disabled={busy || !nextIdea.trim()}>开启下一轮</button>
      </form>
    </section>}
    {view.proposal && !waitingApproval && round.stage !== 'clarifying' &&
      <details className="paper archived-proposal">
        <summary>查看本轮方案</summary>
        <ProposalPanel round={round} proposal={view.proposal} busy={busy} />
      </details>}
    {round.stage === 'clarifying' && <p className="paper muted empty-results">需求明确后，方案会在这里显示。</p>}
  </div>

  return <main className="workspace shell" data-view={pane} data-project-stage={round?.stage}>
    {error && <p role="alert" className="error">{error}</p>}
    {project && <header className="project-header">
      <div className="page-heading project-heading">
        <div><h1>{project.name}</h1><p className="path muted">{project.root}</p></div>
        {round && <div className="toolbar project-actions">
          <span role="status" className="stage" data-stage={round.stage} data-state={round.runState === 'active' ? undefined : round.runState}>
            {round.runState === 'active' ? stageLabel[round.stage] : inactiveLabels[round.runState]}
          </span>
          {showRunControl && <button type="button" className={resume ? 'primary' : undefined} aria-disabled={controlDisabled}
            onClick={() => {
              if (!controlDisabled) void action(() => resume ? api.resume(round.id) : api.pause(round.id))
            }}>{resume ? '继续' : '暂停'}</button>}
        </div>}
      </div>
      {round && <div className="workflow-bar">
        <ol aria-label="项目阶段" className="workflow-steps">
          {steps.map((step, index) => <li key={step.label}
            data-completed={index < currentStep || round.stage === 'complete'}
            aria-current={index === currentStep ? 'step' : undefined}>{step.label}</li>)}
        </ol>
        {chronologicalRounds.length > 0 && <nav aria-label="开发轮次" className="round-links">
          {chronologicalRounds.map((item, index) => <a key={item.id} href={roundUrl(item.id)}
            aria-current={item.id === round.id ? 'page' : undefined}>第 {index + 1} 轮</a>)}
        </nav>}
      </div>}
    </header>}
    {!round && !error && <p role="status" className="paper muted">{status}</p>}
    {round && view && <>
      <div className="mobile-workspace">
        <div className="pane-switch" role="group" aria-label="工作台视图">
          {(Object.keys(panes) as Pane[]).map(item => <button key={item} type="button"
            ref={item === 'results' ? resultsButton : undefined}
            aria-controls={'workspace-' + item} aria-pressed={item === pane} onClick={() => setPane(item)}>
            {panes[item]}
          </button>)}
        </div>
        {(waitingApproval || round.stage === 'awaiting_acceptance') && pane !== 'results' &&
          <button className="primary mobile-next" type="button" onClick={() => {
            resultsButton.current?.focus()
            setPane('results')
          }}>
            {waitingApproval ? '查看待批准方案' : '查看预览与验收'}
          </button>}
      </div>
      <div className="workspace-columns">
        <div className="workspace-stack" data-pane="chat" id="workspace-chat">
          <Chat messages={view.messages} busy={busy} correction={!!correction}
            disabled={round.stage === 'complete' || round.runState === 'pausing'}
            send={value => action(() => api.send(round.id, value, !!correction))} />
        </div>
        <aside className="workspace-stack workspace-sidebar" aria-label="进度与成果">
          {waitingApproval || canPreview ? [resultsPanel, progressPanel] : [progressPanel, resultsPanel]}
        </aside>
      </div>
    </>}
  </main>
}
