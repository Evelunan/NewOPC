// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Preview } from './Preview'
import { ProposalPanel } from './Proposal'
import { Results } from './Results'
import { TaskBoard } from './TaskBoard'
import { Chat } from './Chat'
const base = { id: 'r', projectId: 'p', threadId: 't', stage: 'awaiting_approval', runState: 'active', proposalVersion: 2, approvedVersion: null } as const
const proposal = { roundId: 'r', version: 2, markdown: '# Updated', createdAt: '2026-12-03T00:00:00.000Z' }
afterEach(cleanup)

it('等待上一条回复时可以编辑下一条草稿，回复后保留草稿', async () => {
  let finish!: (ok: boolean) => void
  const send = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve }))
  const renderChat = (busy: boolean) => <Chat messages={[]} send={send} busy={busy} correction={false} disabled={false} />
  const { rerender } = render(renderChat(false))
  const draft = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '发送消息' })
  fireEvent.change(draft, { target: { value: '第一条' } })
  fireEvent.click(screen.getByRole('button', { name: '发送' }))
  expect(send).toHaveBeenCalledWith('第一条')
  rerender(renderChat(true))
  expect(draft.disabled).toBe(false)
  fireEvent.change(draft, { target: { value: '第二条草稿' } })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '发送' }).disabled).toBe(true)
  await act(async () => finish(true))
  rerender(renderChat(false))
  expect(draft.value).toBe('第二条草稿')
})

it('方案使用可导航的标题与列表，原始 HTML 保留为文本', () => {
  render(<ProposalPanel round={base} proposal={{ ...proposal,
    markdown: '# 库存流程\n\n- 录入商品\n- 查询库存\n\n<script>invalid()</script>' }}
    approve={vi.fn()} busy={false} />)
  expect(screen.getByRole('heading', { name: '库存流程' })).toBeTruthy()
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['录入商品', '查询库存'])
  expect(screen.getByText('<script>invalid()</script>')).toBeTruthy()
})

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
