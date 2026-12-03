import type { Proposal, Round } from '../shared/types'

export function ProposalPanel({ round, proposal, approve, busy }: {
  round: Round
  proposal: Proposal | undefined
  approve: (version: number) => void
  busy: boolean
}) {
  if (!proposal || round.proposalVersion !== proposal.version || round.stage === 'clarifying') return null
  return <section className="paper" aria-labelledby="proposal-heading">
    <h2 id="proposal-heading">第 {proposal.version} 版方案</h2>
    <div className="document">{proposal.markdown}</div>
    {round.stage === 'awaiting_approval' && <div className="approval">
      <p>批准后，工作台会在本机写入和运行项目代码。代码和依赖脚本以当前 Windows 用户的权限运行。</p>
      <button className="primary" type="button" disabled={busy || round.runState !== 'active'}
        onClick={() => approve(proposal.version)}>批准第 {proposal.version} 版方案</button>
    </div>}
  </section>
}
