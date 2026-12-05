import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { ChatMessage } from '../../shared/types'

export function Chat({ messages, send, busy, correction, disabled }: {
  messages: ChatMessage[]
  send: (text: string) => Promise<boolean>
  busy: boolean
  correction: boolean
  disabled: boolean
}) {
  const [text, setText] = useState('')
  const history = useRef<HTMLOListElement>(null)
  const atEnd = useRef(true)
  const hasMessages = messages.length > 0
  useEffect(() => {
    const list = history.current
    if (list?.clientHeight && atEnd.current) list.scrollTop = list.scrollHeight
  }, [messages])
  useEffect(() => {
    const list = history.current
    if (!hasMessages || !list) return
    const resize = new ResizeObserver(() => {
      if (list.clientHeight && atEnd.current) list.scrollTop = list.scrollHeight
    })
    resize.observe(list)
    return () => resize.disconnect()
  }, [hasMessages])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = text.trim()
    if (disabled || busy || !value) return
    const submittedDraft = text
    setText('')
    if (await send(value)) {
      atEnd.current = true
    } else {
      setText(draft => draft || submittedDraft)
    }
  }
  return <section className="paper chat-panel" aria-labelledby="chat-heading">
    <header className="panel-heading"><h2 id="chat-heading">项目对话</h2></header>
    {!hasMessages && <p className="chat-empty muted">从你想解决的问题开始，和工作台一起明确需求。</p>}
    {hasMessages && <ol ref={history} className="chat-history" aria-live="polite"
      onScroll={event => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
        if (clientHeight) atEnd.current = scrollHeight - scrollTop - clientHeight < 32
      }}>
      {messages.map(message => <li key={message.id} data-role={message.role}>
        <strong>{message.role === 'user' ? '你' : '工作台'}</strong><p>{message.text}</p>
      </li>)}
    </ol>}
    <form className="chat-composer" onSubmit={submit}>
      <label className="sr-only" htmlFor="chat-text">{correction ? '修改要求' : '发送消息'}</label>
      <textarea id="chat-text" rows={3} value={text} maxLength={10000} required
        placeholder={correction ? '告诉工作台需要修改什么' : '描述想法或补充需求'}
        disabled={disabled} onChange={event => setText(event.currentTarget.value)} />
      <div className="composer-footer">
        <small>{disabled ? '当前阶段暂停接收消息。' : '消息与必要的项目上下文会发送至已配置的模型服务。'}</small>
        {busy && !disabled && <small aria-live="polite">正在处理上一项操作，可以继续编辑草稿。</small>}
        <button className="primary" disabled={disabled || busy || !text.trim()}>{correction ? '提交修正' : '发送'}</button>
      </div>
    </form>
  </section>
}
