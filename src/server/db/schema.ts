import type { Database } from 'better-sqlite3'

const migrations = [`
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    root TEXT NOT NULL,
    root_key TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );
  CREATE TABLE rounds (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    thread_id TEXT NOT NULL UNIQUE,
    idea TEXT NOT NULL,
    stage TEXT NOT NULL DEFAULT 'clarifying',
    run_state TEXT NOT NULL DEFAULT 'active',
    proposal_version INTEGER NOT NULL DEFAULT 0,
    approved_version INTEGER,
    created_at TEXT NOT NULL
  );
  CREATE INDEX rounds_by_project ON rounds(project_id);
`]

export function migrate(db: Database) {
  db.transaction(() => {
    db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)')
    const applied = db.prepare<[], { version: number }>('SELECT version FROM schema_migrations').all()
    const versions = new Set(applied.map(row => row.version))
    if (applied.some(row => row.version > migrations.length)) {
      throw new Error('当前工作台版本无法读取此数据库')
    }
    const record = db.prepare('INSERT INTO schema_migrations (version) VALUES (?)')
    migrations.forEach((sql, index) => {
      const version = index + 1
      if (!versions.has(version)) {
        db.exec(sql)
        record.run(version)
      }
    })
  }).immediate()
}
