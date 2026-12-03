import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { buildApi } from './api'
import { openDatabase } from './db'
import { createProjectStore } from './projects'

let tmp: string
let root: string
let db: ReturnType<typeof openDatabase>
const input = () => ({ name: '笔记', root, idea: '记录笔记' })

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'opc-projects-'))
  root = await mkdir(join(tmp, 'project')).then(() => join(tmp, 'project'))
  db = openDatabase(join(tmp, 'workbench.sqlite'))
})

afterEach(async () => {
  if (db?.open) db.close()
  await rm(tmp, { recursive: true, force: true })
})

it('创建空目录的项目和首轮，重新打开数据库后可读取', async () => {
  const created = await createProjectStore(db).createProject(input())
  expect(created.round).toMatchObject({ projectId: created.project.id, stage: 'clarifying', approvedVersion: null })
  expect(await readdir(root)).toEqual([])
  db.close()
  db = openDatabase(join(tmp, 'workbench.sqlite'))
  const store = createProjectStore(db)
  expect(store.listProjects()).toEqual([created.project])
  expect(store.getProject(created.project.id)).toEqual(created.project)
  expect(store.listRounds(created.project.id)).toEqual([created.round])
  expect(store.getRoundIdea(created.round.id)).toBe(input().idea)
})

it('拒绝非空目录并保留目录内容', async () => {
  await writeFile(join(root, 'existing.txt'), 'keep')
  const store = createProjectStore(db)
  await expect(store.createProject(input())).rejects.toMatchObject({ code: 'DIRECTORY_NOT_EMPTY' })
  expect(await readdir(root)).toEqual(['existing.txt'])
  expect(store.listProjects()).toEqual([])
})

it('拒绝不存在的目录、文件和重复绑定', async () => {
  const file = join(tmp, 'file')
  await writeFile(file, '')
  const store = createProjectStore(db)
  await expect(store.createProject({ ...input(), root: file })).rejects.toMatchObject({ code: 'DIRECTORY_INVALID' })
  await expect(store.createProject({ ...input(), root: join(tmp, 'missing') })).rejects.toMatchObject({ code: 'DIRECTORY_INVALID' })
  await store.createProject(input())
  await expect(store.createProject(input())).rejects.toMatchObject({ code: 'DIRECTORY_BOUND' })
})

it('只有认证请求打开文件夹选择器，取消不创建项目', async () => {
  const headers = { host: '127.0.0.1:4315' }
  let invocations = 0
  const app = buildApi({ port: 4315, token: 'fixture', db, pickFolder: async () => { invocations++; return null } })
  try {
    const options = { method: 'POST' as const, url: '/api/folders/select' }
    expect((await app.inject({ ...options, headers })).statusCode).toBe(403)
    expect(invocations).toBe(0)
    expect((await app.inject({ ...options, headers: { ...headers, 'x-workbench-token': 'fixture' } })).json()).toEqual({ path: null })
    expect(invocations).toBe(1)
    expect((await app.inject({ url: '/api/projects', headers })).json()).toEqual([])
  } finally { await app.close() }
})
