import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

function Home() {
  const [status, setStatus] = useState('正在连接本地服务…')
  useEffect(() => {
    fetch('/api/health').then(async response => {
      if (!response.ok || !(await response.json()).ok) throw new Error()
      setStatus('本地服务已连接')
    }).catch(() => setStatus('本地服务连接失败，请检查工作台是否已启动。'))
  }, [])
  return <main><h1>本地 AI 开发工作台</h1><p role="status">{status}</p></main>
}

createRoot(document.getElementById('root')!).render(<Home />)
