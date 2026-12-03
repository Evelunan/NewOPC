import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { buildApi } from '../api'
import { openDatabase } from '../db'
import { createProjectStore } from '../projects/store'
import { createWorkflow } from './approval'

it('重启后继续等待同一轮、同一版本的明确批准，批准前目录保持空', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'opc-workflow-'))
  const root = join(temp, 'workspace')
  await mkdir(root)
  const filename = join(temp, 'db.sqlite')
  let db = openDatabase(filename)
  try {
    const { round } = await createProjectStore(db).createProject({ name: 'Notes', idea: 'Save notes', root })
    const id = round.id
    await createWorkflow(db).submitProposal(id, '# 初始方案')
    expect((await createWorkflow(db).getPendingApproval(id))?.version).toBe(1)
    db.close()
    db = openDatabase(filename)
    const workflow = createWorkflow(db)
    expect(await workflow.getPendingApproval(id)).toEqual({ roundId: id, version: 1 })
    expect(await readdir(root)).toEqual([])
    const app = buildApi({ port: 4315, db, token: 'fixture' })
    const url = '/api/rounds/' + id + '/proposals/'
    try {
      const headers = { host: '127.0.0.1:4315', 'x-workbench-token': 'fixture' }
      const stale = await app.inject({ method: 'POST', url: url + '2/approve', headers })
      expect(stale.statusCode).toBe(409)
      expect((await workflow.getPendingApproval(id))?.version).toBe(1)
      const approved = await app.inject({ method: 'POST', url: url + '1/approve', headers })
      expect(approved.statusCode).toBe(200)
      expect(approved.json()).toMatchObject({ threadId: round.threadId, stage: 'planning', approvedVersion: 1 })
      expect(await workflow.getPendingApproval(id)).toBeNull()
      expect(await readdir(root)).toEqual([])
    } finally { await app.close() }
  } finally {
    if (db.open) db.close()
    await rm(temp, { recursive: true, force: true })
  }
})
