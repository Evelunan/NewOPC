import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openDatabase } from '../db'
import { createProjectStore } from '../projects/store'
import { createProposalStore } from '../projects/proposals'
import { createRunner } from './runner'
import { createPreview } from './preview'

it('预览健康验证后返回可复用本机地址，停止后重启核对为未就绪', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'opc-preview-'))
  const root = join(temp, 'app')
  await mkdir(root)
  const program = join(temp, 'fixture.cjs')
  await writeFile(program, `
    require('http').createServer((req,res) => {
      if(req.url === '/__workbench' && req.headers['x-workbench-preview']===process.env.WORKBENCH_PREVIEW_TOKEN) {
        res.end('ready')
      } else res.end('app')
    }).listen(Number(process.env.PORT),'127.0.0.1')
  `)
  const db = openDatabase(join(temp, 'test.sqlite'))
  const runner = createRunner(db, { npmCli: program })
  const preview = createPreview(db, runner)
  try {
    const id = (await createProjectStore(db).createProject({root, name:'Notes', idea:'Save notes'})).round.id
    const store = createProposalStore(db)
    store.approveProposal(id, store.saveProposal(id, '# Notes').version)
    db.prepare("UPDATE rounds SET stage = 'awaiting_acceptance' WHERE id = ?").run(id)
    expect(preview.get(id).ready).toBe(false)
    const started = await preview.startPreview(id)
    expect(started.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(await (await fetch(started.url)).text()).toBe('app')
    expect(await preview.startPreview(id)).toEqual(started)
    await preview.stopPreview(id)
    expect(preview.get(id).ready).toBe(false)
    await createPreview(db, runner).reconcile()
    expect(preview.get(id).url).toBeNull()
  } finally { await preview.close(); db.close(); await rm(temp, { recursive: true, force: true }) }
})
