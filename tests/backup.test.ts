import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { latestVerifiedBackup } from '../app/lib/backupStatus.server';
import { createVerifiedBackup, restoreVerifiedBackup, verifyDatabaseSnapshot } from '../app/lib/databaseBackup.server';

test('online backup includes WAL writes, restores separately, and detects later corruption', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'clinic-backup-'));
  const sources = {
    audit: path.join(root, 'audit.sqlite'), appointments: path.join(root, 'appointments.sqlite'),
    auth: path.join(root, 'auth.sqlite'), loginLimits: path.join(root, 'login-limits.sqlite'),
    kioskLimits: path.join(root, 'kiosk-limits.sqlite'),
  };
  process.env.AUDIT_LOG_DB_PATH = sources.audit;
  process.env.CLINIC_APPOINTMENTS_DB_PATH = sources.appointments;
  process.env.CLINIC_AUTH_DB_PATH = sources.auth;
  process.env.CLINIC_LOGIN_RATE_LIMIT_DB_PATH = sources.loginLimits;
  process.env.KIOSK_RATE_LIMIT_DB_PATH = sources.kioskLimits;
  process.env.CLINIC_BACKUP_DIR = path.join(root, 'backups');
  const { appendAuditEvent, getAuditStoreStatus } = await import('../app/lib/auditStore.server');
  const { createAppointment } = await import('../app/lib/appointmentStore.server');
  const { SharedRateLimiter } = await import('../app/lib/sharedRateLimit.server');
  appendAuditEvent({ module: 'appointments', action: 'Appointment created', relatedRecordId: 'backup-test', result: 'success', sessionId: null });
  createAppointment({ name: 'Fictional Test', contact: '4085550199', date: '2099-01-01', time: '9:00 AM', practitioner: '\u005cu674e\u005cu533b\u005cu751f' });
  for (const file of [sources.loginLimits, sources.kioskLimits]) new SharedRateLimiter(file, 8, 60_000).close();
  const auth = new DatabaseSync(sources.auth);
  auth.exec('CREATE TABLE consumed_admin_totp (credential TEXT PRIMARY KEY, counter INTEGER NOT NULL)');
  auth.close();
  try {
    // The CLI must load the same .env.local paths as Next.js, rather than silently
    // using its default .data directory when launched from VS Code/PowerShell.
    const settings = {
      AUDIT_LOG_DB_PATH: sources.audit,
      CLINIC_APPOINTMENTS_DB_PATH: sources.appointments,
      CLINIC_AUTH_DB_PATH: sources.auth,
      CLINIC_LOGIN_RATE_LIMIT_DB_PATH: sources.loginLimits,
      KIOSK_RATE_LIMIT_DB_PATH: sources.kioskLimits,
      CLINIC_BACKUP_DIR: process.env.CLINIC_BACKUP_DIR,
    };
    writeFileSync(path.join(root, '.env.local'), Object.entries(settings)
      .map(([key, value]) => `${key}=${JSON.stringify(value?.replaceAll('\\', '/'))}`).join('\n'));
    const environment: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'development' };
    for (const key of Object.keys(settings)) delete environment[key];
    const output = execFileSync(process.execPath, [
      path.join(process.cwd(), 'node_modules/tsx/dist/cli.mjs'),
      path.join(process.cwd(), 'scripts/backup.ts'),
    ], { cwd: root, env: environment, encoding: 'utf8' });
    assert.match(output, /Backup and isolated restore verification passed/);
    assert.ok(await latestVerifiedBackup(), 'the CLI receipt matches the configured application sources');
    const result = await createVerifiedBackup(sources, process.env.CLINIC_BACKUP_DIR);
    assert.ok(await latestVerifiedBackup());
    const recovery = path.join(root, 'recovery');
    restoreVerifiedBackup(result.directory, recovery);
    assert.doesNotThrow(() => verifyDatabaseSnapshot(path.join(recovery, 'audit.sqlite'), 'audit'));
    assert.throws(() => restoreVerifiedBackup(result.directory, recovery), /EEXIST/);
    assert.doesNotThrow(() => verifyDatabaseSnapshot(path.join(recovery, 'audit.sqlite'), 'audit'));
    assert.equal(statSync(result.directory).mode & 0o077, 0);
    const audit = path.join(result.directory, 'audit.sqlite');
    const appointments = path.join(result.directory, 'appointments.sqlite');
    assert.equal(statSync(audit).mode & 0o077, 0);
    assert.doesNotThrow(() => verifyDatabaseSnapshot(audit, 'audit'));
    const restored = new DatabaseSync(appointments, { readOnly: true });
    assert.equal((restored.prepare('SELECT count(*) as count FROM appointments').get() as { count: number }).count, 1);
    restored.close();
    const changed = new DatabaseSync(audit);
    changed.exec("DROP TRIGGER audit_log_no_update; UPDATE audit_log SET result = 'failed'");
    changed.close();
    assert.throws(() => verifyDatabaseSnapshot(audit, 'audit'), /audit-chain/);
    assert.equal(await latestVerifiedBackup(), null);
    assert.equal(getAuditStoreStatus().chainValid, true, 'restore checks never modify the working database');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a missing source cannot create a misleading successful backup', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'clinic-missing-backup-'));
  try {
    await assert.rejects(createVerifiedBackup({
      audit: path.join(root, 'absent.sqlite'), appointments: path.join(root, 'also-absent.sqlite'),
      auth: path.join(root, 'auth.sqlite'), loginLimits: path.join(root, 'login.sqlite'), kioskLimits: path.join(root, 'kiosk.sqlite'),
    }, path.join(root, 'backups')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

