import { createRoot } from 'react-dom/client'
import { ProjectList } from './projects/ProjectList'
import { Workbench } from './workbench/Workbench'
import './styles.css'

const projectId = new URLSearchParams(location.search).get('project')
createRoot(document.getElementById('root')!).render(<>
  <header className="brand">
    <div className="brand-inner">
      <a href="/" className="brand-link"><span aria-hidden="true" className="brand-mark" />本地 AI 开发工作台</a>
      {projectId && <a href="/" className="brand-nav">所有项目</a>}
    </div>
  </header>
  {projectId ? <Workbench projectId={projectId} /> :
    <ProjectList openProject={id => location.assign('?project=' + encodeURIComponent(id))} />}
</>)
