import { randomUUID } from 'node:crypto'
import { readdirSync, realpathSync } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, parse } from 'node:path'
import type { Database } from 'better-sqlite3'
import type { CreateProjectInput, Project, Round } from '../../shared/types'

export class ProjectError extends Error {
  constructor(readonly code: string, message: string, readonly statusCode = 400) {
    super(message)
  }
}

function invalidDirectory() {
  return new ProjectError('DIRECTORY_INVALID', '请选择存在且可访问的文件夹。')
}

export function directoryKey(path: string) {
  return process.platform === 'win32' ? path.toUpperCase() : path
}

export async function resolveDirectory(input: string): Promise<string> {
  const windows = process.platform === 'win32'
  if (!isAbsolute(input) || input.includes('\0') || (windows &&
    (parse(input).root.length <= 1 || input.replaceAll('/', '\\').startsWith('\\\\?\\') ||
      input.replaceAll('/', '\\').startsWith('\\\\.\\')))) throw invalidDirectory()
  try {
    const root = await realpath(input)
    if ((await stat(root)).isDirectory()) return root
  } catch {
    throw invalidDirectory()
  }
  throw invalidDirectory()
}

export function createProjectStore(db: Database) {
  const findBinding = db.prepare('SELECT id FROM projects WHERE root_key = ?')
  const insertProject = db.prepare(`
    INSERT INTO projects (id, name, root, root_key, created_at) VALUES (?, ?, ?, ?, ?)
  `)
  const insertRound = db.prepare(`
    INSERT INTO rounds (id, project_id, thread_id, idea, created_at) VALUES (?, ?, ?, ?, ?)
  `)
  const insert = db.transaction((input: CreateProjectInput, root: string) => {
    const key = directoryKey(root)
    if (findBinding.get(key)) throw new ProjectError('DIRECTORY_BOUND', '此文件夹已绑定其他项目。', 409)
    let entries: string[]
    try {
      if (directoryKey(realpathSync(root)) !== key) throw invalidDirectory()
      entries = readdirSync(root)
    } catch {
      throw invalidDirectory()
    }
    if (entries.length) throw new ProjectError('DIRECTORY_NOT_EMPTY', '此文件夹已有内容，请选择一个空文件夹。', 409)
    const now = new Date().toISOString()
    const project: Project = { id: randomUUID(), name: input.name, root, createdAt: now }
    const round: Round = {
      id: randomUUID(), projectId: project.id, threadId: randomUUID(), stage: 'clarifying',
      runState: 'active', proposalVersion: 0, approvedVersion: null,
    }
    insertProject.run(project.id, project.name, root, key, now)
    insertRound.run(round.id, project.id, round.threadId, input.idea, now)
    return { project, round }
  })

  return {
    async createProject(input: CreateProjectInput) {
      return insert.immediate(input, await resolveDirectory(input.root))
    },
    listProjects() {
      return db.prepare<[], Project>(`
        SELECT id, name, root, created_at AS createdAt FROM projects
        WHERE EXISTS (SELECT 1 FROM v1_rounds WHERE project_id = projects.id)
        ORDER BY created_at DESC, rowid DESC
      `).all()
    },
    getProject(id: string) {
      return db.prepare<[string], Project>(`
        SELECT id, name, root, created_at AS createdAt FROM projects WHERE id = ?
          AND EXISTS (SELECT 1 FROM v1_rounds WHERE project_id = projects.id)
      `).get(id) ?? null
    },
    listRounds(projectId: string) {
      return db.prepare<[string], Round>(`
        SELECT id, project_id AS projectId, thread_id AS threadId, stage, run_state AS runState,
          proposal_version AS proposalVersion, approved_version AS approvedVersion
        FROM v1_rounds WHERE project_id = ? ORDER BY created_at DESC, rowid DESC
      `).all(projectId)
    },
    getRound(id: string) {
      return db.prepare<[string], Round>(`
        SELECT id, project_id AS projectId, thread_id AS threadId, stage, run_state AS runState,
          proposal_version AS proposalVersion, approved_version AS approvedVersion
        FROM rounds WHERE id = ?
      `).get(id) ?? null
    },
    getRoundIdea(id: string) {
      return db.prepare<[string], { idea: string }>('SELECT idea FROM rounds WHERE id = ?').get(id)?.idea ?? null
    },
  }
}
