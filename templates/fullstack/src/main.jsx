import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

const initial = { title: '', content: '' }
async function request(path = '', options) {
  const response = await fetch('/api/notes' + path, options)
  if (!response.ok) throw new Error('操作失败，请重试。')
  return response.status === 204 ? null : response.json()
}
function App() {
  const [notes, setNotes] = useState(null)
  const [draft, setDraft] = useState(initial)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { request().then(setNotes).catch(() => setError('无法读取笔记。')) }, [])
  async function save(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await request(draft.id ? '/' + draft.id : '', {
        method: draft.id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft),
      })
      setNotes(await request())
      setDraft(initial)
    } catch (error) { setError(error.message) } finally { setBusy(false) }
  }
  async function remove(id) {
    setBusy(true)
    setError('')
    try {
      await request('/' + id, { method: 'DELETE' })
      setNotes(await request())
      if (draft.id === id) setDraft(initial)
    } catch (error) { setError(error.message) } finally { setBusy(false) }
  }
  return <main>
    <h1>本地笔记</h1>
    <form onSubmit={save}>
      <label>标题<input value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} required maxLength={180} /></label>
      <label>内容<textarea value={draft.content} onChange={event => setDraft({ ...draft, content: event.target.value })} rows={4} maxLength={20000} /></label>
      <button disabled={busy}>{draft.id ? '保存修改' : '添加笔记'}</button>
      {draft.id && <button type="button" onClick={() => setDraft(initial)}>取消编辑</button>}
    </form>
    {error && <p role="alert">{error}</p>}
    {notes?.length === 0 && <p>暂无笔记。</p>}
    {notes?.map(note => <article key={note.id}>
      <h2>{note.title}</h2><p>{note.content}</p>
      <button disabled={busy} onClick={() => setDraft(note)}>编辑</button>
      <button disabled={busy} onClick={() => remove(note.id)}>删除</button>
    </article>)}
  </main>
}
createRoot(document.getElementById('root')).render(<App />)
