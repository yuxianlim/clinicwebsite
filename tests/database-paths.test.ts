import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { databasePath, officialDatabaseConfiguration } from '../app/lib/databasePaths.server';

const names = [
  'CLINIC_REQUIRE_OFFICIAL_DATABASE', 'CLINIC_OFFICIAL_DATABASE_DIR', 'AUDIT_LOG_DB_PATH',
  'CLINIC_APPOINTMENTS_DB_PATH', 'CLINIC_AUTH_DB_PATH', 'CLINIC_LOGIN_RATE_LIMIT_DB_PATH',
  'KIOSK_RATE_LIMIT_DB_PATH',
] as const;

const preserveEnvironment = () => {
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  return () => {
    for (const name of names) {
      const value = previous[name];
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  };
};

test('protected deployments require the complete official database configuration and reject fallbacks', () => {
  const restore = preserveEnvironment();
  try {
    process.env.CLINIC_REQUIRE_OFFICIAL_DATABASE = 'true';
    process.env.CLINIC_OFFICIAL_DATABASE_DIR = path.resolve('/official');
    for (const name of names.slice(2)) delete process.env[name];
    assert.throws(() => databasePath('AUDIT_LOG_DB_PATH', 'clinic-audit.sqlite'), /required/);

    process.env.AUDIT_LOG_DB_PATH = path.resolve('/official/.data/clinic-audit.sqlite');
    assert.throws(() => databasePath('AUDIT_LOG_DB_PATH', 'clinic-audit.sqlite'), /fallback directory/);
    process.env.AUDIT_LOG_DB_PATH = path.resolve('/official/old-clinic-audit.sqlite');
    assert.throws(() => databasePath('AUDIT_LOG_DB_PATH', 'clinic-audit.sqlite'), /approved official filename/);

    Object.assign(process.env, {
      AUDIT_LOG_DB_PATH: path.resolve('/official/clinic-audit.sqlite'),
      CLINIC_APPOINTMENTS_DB_PATH: path.resolve('/official/clinic-appointments.sqlite'),
      CLINIC_AUTH_DB_PATH: path.resolve('/official/clinic-auth.sqlite'),
      CLINIC_LOGIN_RATE_LIMIT_DB_PATH: path.resolve('/official/clinic-login-limits.sqlite'),
      KIOSK_RATE_LIMIT_DB_PATH: path.resolve('/official/clinic-rate-limits.sqlite'),
    });
    assert.deepEqual(Object.values(officialDatabaseConfiguration()).map((value) => path.basename(value)), [
      'clinic-audit.sqlite', 'clinic-appointments.sqlite', 'clinic-auth.sqlite',
      'clinic-login-limits.sqlite', 'clinic-rate-limits.sqlite',
    ]);
  } finally { restore(); }
});

test('development retains an explicit isolated fallback when protection is disabled', () => {
  const restore = preserveEnvironment();
  try {
    delete process.env.CLINIC_REQUIRE_OFFICIAL_DATABASE;
    delete process.env.AUDIT_LOG_DB_PATH;
    assert.equal(databasePath('AUDIT_LOG_DB_PATH', 'clinic-audit.sqlite'), path.join(process.cwd(), '.data', 'clinic-audit.sqlite'));
  } finally { restore(); }
});
