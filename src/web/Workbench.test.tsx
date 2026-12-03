// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Preview } from './Preview'
import { ProposalPanel } from './Proposal'
import { Results } from './Results'
import { TaskBoard } from './TaskBoard'
const base = { id: 'r', projectId: 'p', threadId: 't', stage: 'awaiting_approval', runState: 'active', proposalVersion: 2, approvedVersion: null } as const
const proposal = { roundId: 'r', version: 2, markdown: '# Updated', createdAt: '2026-12-03T00:00:00.000Z' }
afterEach(cleanup)

it('只展示当前版本的明确批准动作，修订后旧方案无法点击', () => {
  const approve = vi.fn()
  const { rerender } = render(<ProposalPanel round={base} proposal={proposal} approve={approve} busy={false} />)
  screen.getByRole('button', { name: '批准第 2 版方案' }).click()
  expect(approve).toHaveBeenCalledWith(2)
  rerender(<ProposalPanel round={{ ...base, stage: 'clarifying', proposalVersion: 3 }} proposal={proposal} approve={approve} busy={false} />)
  expect(screen.queryByRole('button', { name: /批准/ })).toBeNull()
})

it('任务面板显示角色、任务、阻塞原因和真正的暂停状态', () => {
  const event = { id: 1, roundId: 'r', kind: 'agent_status', createdAt: proposal.createdAt,
    payload: { role: 'development', task: '修改组件', status: 'blocked', message: '构建失败' } }
  const { rerender } = render(<TaskBoard events={[event]} runState="pausing" />)
  expect(screen.getByText('正在暂停')).toBeTruthy()
  expect(screen.getByText('开发 Agent')).toBeTruthy()
  expect(screen.getByText('构建失败')).toBeTruthy()
  rerender(<TaskBoard events={[event]} runState="paused" />)
  expect(screen.getByText('已暂停')).toBeTruthy()
})

it('历史记录中的设计澄清显示等待补充', () => {
  const event = { id: 1, roundId: 'r', kind: 'agent_status', createdAt: proposal.createdAt,
    payload: { role: 'design', task: 'clarify', status: 'completed', message: '设计 Agent 需要进一步澄清' } }
  render(<TaskBoard events={[event]} runState="active" />)
  expect(screen.getByText('等待补充')).toBeTruthy()
  expect(screen.getByText('需求澄清')).toBeTruthy()
  expect(screen.queryByText('已完成')).toBeNull()
})

it('分别显示失败与未运行的测试，仅在预览就绪时提供链接', () => {
  const { rerender } = render(<Preview ready={false} url={null} />)
  expect(screen.queryByRole('link', { name: '打开预览' })).toBeNull()
  rerender(<Preview ready={true} url="http://127.0.0.1:4317" />)
  expect(screen.getByRole('link', { name: '打开预览' }).getAttribute('href')).toBe('http://127.0.0.1:4317')
  render(<Results result={{ changedFiles: [], commands: [], knownIssues: [], previewReady: false,
    tests: [{ name: 'first', status: 'failed' }, { name: 'second', status: 'not_run' }] }} />)
  expect(screen.getByText('失败')).toBeTruthy()
  expect(screen.getByText('未运行')).toBeTruthy()
})
