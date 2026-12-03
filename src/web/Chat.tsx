import { useState, type FormEvent } from 'react'
import type { ChatMessage } from '../shared/types'

export function Chat({ messages, send, busy, correction, disabled }: {
  messages: ChatMessage[]
  send: (text: string) => Promise<boolean>
  busy: boolean
  correction: boolean
  disabled: boolean
}) {
  const [text, setText] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = text.trim()
    if (value && await send(value)) setText('')
  }
  return <section className="paper" aria-labelledby="chat-heading">
    <h2 id="chat-heading">项目对话</h2>
    {messages.length > 0 && <ol className="chat-history" aria-live="polite">
      {messages.map(message => <li key={message.id}>
        <strong>{message.role === 'user' ? '你' : '工作台'}</strong><p>{message.text}</p>
      </li>)}
    </ol>}
    <form onSubmit={submit}>
      <label htmlFor="chat-text">{correction ? '修改要求' : '发送消息'}</label>
      <textarea id="chat-text" rows={3} value={text} maxLength={10000} required
        disabled={disabled || busy} onChange={event => setText(event.currentTarget.value)} />
      <button className="primary" disabled={disabled || busy || !text.trim()}>{correction ? '提交修正' : '发送'}</button>
    </form>
  </section>
}
