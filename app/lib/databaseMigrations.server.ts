import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type SqliteMigration = { id: string; sql: string };

/** Applies additive, checksum-pinned migrations exactly once per SQLite store. */
export const applySqliteMigrations = (database: DatabaseSync, migrations: SqliteMigration[]) => {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);
  const read = database.prepare('SELECT checksum FROM schema_migrations WHERE id = ?');
  const record = database.prepare('INSERT INTO schema_migrations(id, checksum, applied_at) VALUES (?, ?, ?)');
  for (const migration of migrations) {
    const checksum = createHash('sha256').update(migration.sql).digest('hex');
    const existing = read.get(migration.id) as { checksum: string } | undefined;
    if (existing) {
      if (existing.checksum !== checksum) throw new Error(`Migration checksum mismatch: ${migration.id}`);
      continue;
    }
    database.exec('BEGIN IMMEDIATE');
    try {
      database.exec(migration.sql);
      record.run(migration.id, checksum, new Date().toISOString());
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }
};

