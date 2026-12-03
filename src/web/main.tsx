import { createRoot } from 'react-dom/client'
import { ProjectList } from './ProjectList'
import { Workbench } from './Workbench'
import './styles.css'

const projectId = new URLSearchParams(location.search).get('project')
createRoot(document.getElementById('root')!).render(<>
  <header className="brand"><a href="/">本地 AI 开发工作台</a></header>
  {projectId ? <Workbench projectId={projectId} /> :
    <ProjectList openProject={id => location.assign('?project=' + encodeURIComponent(id))} />}
</>)
