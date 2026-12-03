import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openDatabase } from './db'
import { createProjectStore } from './projects'
import { createProposalStore } from './proposals'

let temp: string
let db: ReturnType<typeof openDatabase>
let id: string
beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), 'opc-proposal-'))
  const root = join(temp, 'workspace')
  await mkdir(root)
  db = openDatabase(join(temp, 'db.sqlite'))
  id = (await createProjectStore(db).createProject({ name: 'Notes', root, idea: 'Keep notes' })).round.id
})
afterEach(async () => {
  if (db?.open) db.close()
  await rm(temp, { recursive: true, force: true })
})
it('仅批准当前版本，修改使旧批准失效', () => {
  const store = createProposalStore(db)
  const first = store.saveProposal(id, '# 第一版')
  expect(first.version).toBe(1)
  expect(() => store.assertApproved(id, first.version)).toThrow('APPROVAL_REQUIRED')
  expect(store.approveProposal(id, first.version).approvedVersion).toBe(1)
  store.assertApproved(id, 1)
  const second = store.saveProposal(id, '# 第二版')
  expect(second.version).toBe(2)
  expect(() => store.approveProposal(id, 1)).toThrow('STALE_PROPOSAL')
  expect(() => store.assertApproved(id, 1)).toThrow('APPROVAL_REQUIRED')
  expect(() => store.assertApproved(id, 2)).toThrow('APPROVAL_REQUIRED')
  expect(store.listProposals(id).map(p => p.version)).toEqual([1, 2])
})
