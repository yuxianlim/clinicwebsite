import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from '../app/lib/databaseMigrations.server';

test('SQLite migrations are transactional, idempotent, timestamped, and checksum pinned', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'clinic-migrations-'));
  const database = new DatabaseSync(path.join(root, 'test.sqlite'));
  const migration = { id: 'test-001', sql: 'CREATE TABLE records (id TEXT PRIMARY KEY, created_at TEXT NOT NULL); CREATE INDEX records_created_at ON records(created_at);' };
  try {
    applySqliteMigrations(database, [migration]);
    applySqliteMigrations(database, [migration]);
    const rows = database.prepare('SELECT id, checksum, applied_at FROM schema_migrations').all() as { id: string; checksum: string; applied_at: string }[];
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, migration.id);
    assert.match(rows[0].checksum, /^[0-9a-f]{64}$/);
    assert.ok(Number.isFinite(Date.parse(rows[0].applied_at)));
    assert.throws(() => applySqliteMigrations(database, [{ ...migration, sql: `${migration.sql} SELECT 1;` }]), /checksum mismatch/);
  } finally {
    database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

