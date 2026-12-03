import { useEffect, useState, type FormEvent } from 'react'
import type { Project, Round } from '../../shared/types'
import { api, stageLabel } from '../api'

type Entry = { project: Project; stage: Round['stage'] | null; lastActivity: string }

export function ProjectList({ openProject }: { openProject: (id: string) => void }) {
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [formError, setFormError] = useState('')
  const [root, setRoot] = useState('')
  const [busy, setBusy] = useState<'select' | 'create' | null>(null)
  async function load() {
    setLoadError('')
    try {
      const projects = await api.listProjects()
      setEntries(await Promise.all(projects.map(async project => {
        const [round] = await api.listRounds(project.id)
        const latest = round && (await api.listEvents(round.id)).at(-1)
        return { project, stage: round?.stage ?? null, lastActivity: latest?.createdAt ?? project.createdAt }
      })))
    } catch (error) {
      setLoadError((error as Error).message)
    }
  }
  useEffect(() => { void load() }, [])
  async function selectFolder() {
    setBusy('select')
    setFormError('')
    try {
      const { path } = await api.selectFolder()
      if (path !== null) setRoot(path)
    } catch (error) {
      setFormError((error as Error).message)
    } finally {
      setBusy(null)
    }
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    setBusy('create')
    setFormError('')
    try {
      const { project } = await api.createProject({
        name: String(fields.get('name')), idea: String(fields.get('idea')), root,
      })
      openProject(project.id)
    } catch (error) {
      setFormError((error as Error).message)
    } finally {
      setBusy(null)
    }
  }
  return <main className="home shell">
    <header className="page-heading">
      <div>
        <h1 id="project-heading">我的项目</h1>
        <p className="muted">在本机创建项目，查看开发进度与交付结果。</p>
      </div>
      <a className="button primary" href="#project-name">新建项目</a>
    </header>
    <div className="home-grid">
    <section className="paper projects-panel" aria-labelledby="project-list-heading">
      <header className="panel-heading">
        <h2 id="project-list-heading">项目列表</h2>
        {(entries?.length ?? 0) > 0 && <span className="muted">{entries?.length} 个项目</span>}
      </header>
      {loadError && <p role="alert">{loadError} <button onClick={() => void load()}>重试</button></p>}
      {entries === null && !loadError && <p role="status">正在读取项目…</p>}
      {entries?.length === 0 && <div className="project-empty">
        <span className="folder-mark" aria-hidden="true" />
        <h3>还没有项目</h3>
        <p className="muted">选择一个空文件夹，再描述你想做的应用。</p>
      </div>}
      {!!entries?.length && <ul className="project-list">
        {entries.map(({ project, stage, lastActivity }) => <li key={project.id}>
          <a className="project-row" href={'?project=' + encodeURIComponent(project.id)}>
            <span className="row-project">
              <strong>{project.name}</strong>
              <small className="path">{project.root}</small>
            </span>
            <span className="stage" data-stage={stage}>{stage ? stageLabel[stage] : '暂无轮次'}</span>
            <time dateTime={lastActivity}>最近活动 {new Date(lastActivity).toLocaleString('zh-CN')}</time>
          </a>
        </li>)}
      </ul>}
    </section>
    <section className="paper create-panel" aria-labelledby="new-heading">
      <header className="panel-heading"><h2 id="new-heading">新建项目</h2></header>
      <form onSubmit={create}>
        <label htmlFor="project-name">项目名称</label>
        <input id="project-name" name="name" required maxLength={120} />
        <label htmlFor="project-root">项目文件夹</label>
        <div className="folder-row">
          <input id="project-root" value={root} onChange={e => setRoot(e.currentTarget.value)}
            required maxLength={32767} aria-describedby="folder-help" />
          <button type="button" onClick={() => void selectFolder()} disabled={busy !== null}>{busy === 'select' ? '正在选择…' : '选择文件夹'}</button>
        </div>
        <small id="folder-help">选择空文件夹，或输入文件夹的绝对路径。</small>
        <label htmlFor="project-idea">你想做什么？</label>
        <textarea id="project-idea" name="idea" placeholder="描述应用要解决的问题和主要功能" required rows={4} maxLength={10000} />
        {formError && <p role="alert" className="error">{formError}</p>}
        <button type="submit" className="primary" disabled={busy !== null}>{busy === 'create' ? '正在创建…' : '创建项目'}</button>
      </form>
    </section>
    </div>
  </main>
}
