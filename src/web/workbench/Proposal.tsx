import Markdown from 'react-markdown'
import type { Proposal, Round } from '../../shared/types'

export function ProposalPanel({ round, proposal, approve, busy }: {
  round: Round
  proposal: Proposal | undefined
  approve?: (version: number) => void
  busy: boolean
}) {
  if (!proposal || round.proposalVersion !== proposal.version || round.stage === 'clarifying') return null
  return <section className="paper proposal-panel" aria-labelledby="proposal-heading">
    <header className="panel-heading"><h2 id="proposal-heading">第 {proposal.version} 版方案</h2></header>
    <div className="proposal-document">
      <Markdown disallowedElements={['img']} components={{
        h1: ({ children }) => <h3>{children}</h3>,
        h2: ({ children }) => <h4>{children}</h4>,
        h3: ({ children }) => <h5>{children}</h5>,
        h4: ({ children }) => <h6>{children}</h6>,
        a: ({ children, href }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
      }}>{proposal.markdown}</Markdown>
    </div>
    {round.stage === 'awaiting_approval' && approve && <div className="approval">
      <p>批准后，工作台会在本机写入和运行项目代码。代码和依赖脚本以当前 Windows 用户的权限运行。</p>
      <button className="primary" type="button" disabled={busy || round.runState !== 'active'}
        onClick={() => approve(proposal.version)}>批准第 {proposal.version} 版方案</button>
    </div>}
  </section>
}
