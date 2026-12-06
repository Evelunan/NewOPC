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
`, `
  CREATE TABLE events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id TEXT NOT NULL REFERENCES rounds(id),
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX events_by_round ON events(round_id, id);
  CREATE TRIGGER record_round_creation AFTER INSERT ON rounds BEGIN
    INSERT INTO events (round_id, kind, payload, created_at)
      VALUES (NEW.id, 'round_created', '{"message":"已创建开发轮次"}', NEW.created_at);
  END;
`, `
  CREATE TABLE proposals (
    round_id TEXT NOT NULL REFERENCES rounds(id),
    version INTEGER NOT NULL,
    markdown TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (round_id, version)
  );
  CREATE TABLE approvals (
    round_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (round_id, version),
    FOREIGN KEY (round_id, version) REFERENCES proposals(round_id, version)
  );
`, `
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id TEXT NOT NULL REFERENCES rounds(id),
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX messages_by_round ON messages(round_id, id);
`, `
  CREATE TABLE command_runs (
    id TEXT PRIMARY KEY,
    round_id TEXT NOT NULL REFERENCES rounds(id),
    operation TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    exit_code INTEGER,
    outcome TEXT NOT NULL,
    pid INTEGER,
    output TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX commands_by_round ON command_runs(round_id);
`, `
  ALTER TABLE rounds ADD COLUMN changed_files TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE rounds ADD COLUMN known_issues TEXT NOT NULL DEFAULT '[]';
  CREATE TABLE test_results (
    round_id TEXT NOT NULL REFERENCES rounds(id),
    name TEXT NOT NULL,
    status TEXT NOT NULL,
    reason TEXT,
    run_id TEXT REFERENCES command_runs(id),
    PRIMARY KEY (round_id, name)
  );
`, `
  CREATE TABLE development_baselines (
    round_id TEXT NOT NULL REFERENCES rounds(id),
    version INTEGER NOT NULL,
    files TEXT NOT NULL,
    PRIMARY KEY (round_id, version)
  );
`, `
  CREATE TABLE previews (
    round_id TEXT PRIMARY KEY REFERENCES rounds(id),
    run_id TEXT NOT NULL REFERENCES command_runs(id),
    pid INTEGER,
    port INTEGER NOT NULL,
    state TEXT NOT NULL
  );
`, `
  CREATE TABLE task_rounds (
    round_id TEXT PRIMARY KEY REFERENCES rounds(id)
  );
  CREATE TABLE task_plans (
    round_id TEXT NOT NULL REFERENCES task_rounds(round_id),
    version INTEGER NOT NULL,
    details TEXT NOT NULL,
    PRIMARY KEY (round_id, version),
    FOREIGN KEY (round_id, version) REFERENCES proposals(round_id, version)
  );
  CREATE TABLE task_executions (
    round_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (round_id, version),
    FOREIGN KEY (round_id, version) REFERENCES task_plans(round_id, version),
    FOREIGN KEY (round_id, version) REFERENCES approvals(round_id, version)
  );
  CREATE VIEW v1_rounds AS
    SELECT rounds.rowid, rounds.* FROM rounds
    WHERE NOT EXISTS (SELECT 1 FROM task_rounds WHERE task_rounds.round_id = rounds.id);
`, `
  CREATE TABLE task_steps (
    round_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    step_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'completed', 'failed', 'blocked')),
    result TEXT,
    reason TEXT,
    PRIMARY KEY (round_id, version, step_id),
    FOREIGN KEY (round_id, version) REFERENCES task_executions(round_id, version)
  );
  CREATE TABLE task_deliveries (
    round_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    delivery TEXT NOT NULL,
    PRIMARY KEY (round_id, version),
    FOREIGN KEY (round_id, version) REFERENCES task_executions(round_id, version)
  );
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
