import type { Database } from 'better-sqlite3'
import type { DeliverySummary, TestResult } from '../../shared/types'
import type { createRunner } from '../runtime/runner'

export function createDelivery(db: Database, runner: ReturnType<typeof createRunner>) {
  const record = db.prepare(`
    INSERT INTO test_results (round_id, name, status, reason, run_id) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(round_id, name) DO UPDATE SET status = excluded.status, reason = excluded.reason, run_id = excluded.run_id
  `)
  return {
    recordTest(id: string, test: TestResult) { record.run(id, test.name, test.status, test.reason ?? null, test.runId ?? null) },
    saveSummary(id: string, changedFiles: string[], knownIssues: string[]) {
      db.prepare('UPDATE rounds SET changed_files = ?, known_issues = ? WHERE id = ?')
        .run(JSON.stringify(changedFiles), JSON.stringify(knownIssues), id)
    },
    getDelivery(id: string): DeliverySummary {
      const row = db.prepare<[string], { changed_files: string; known_issues: string }>(
        'SELECT changed_files, known_issues FROM rounds WHERE id = ?',
      ).get(id)
      return {
        changedFiles: JSON.parse(row?.changed_files ?? '[]'),
        commands: runner.listResults(id),
        tests: db.prepare<[string], TestResult>(`
          SELECT name, status, reason, run_id AS runId FROM test_results WHERE round_id = ? ORDER BY rowid
        `).all(id),
        knownIssues: JSON.parse(row?.known_issues ?? '[]'),
        previewReady: false,
      }
    },
  }
}
