import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { permissionsForRole, roleHasPermission } from '../app/lib/authorization.server';
import { productionReadinessErrors } from '../app/lib/productionReadiness.server';
import { stripeConfiguration, stripeConfigurationErrors } from '../app/lib/stripeConfiguration.server';

test('Stripe configuration is runtime-only, mode-matched, and rejects public secret delivery', () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, { STRIPE_SECRET_KEY: 'sk_test_secret', STRIPE_PUBLISHABLE_KEY: 'pk_test_public' });
    delete process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
    assert.equal(stripeConfiguration().mode, 'test');
    assert.deepEqual(stripeConfigurationErrors(), []);
    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_live_wrong_mode';
    assert.equal(stripeConfiguration().mode, null);
    assert.ok(stripeConfigurationErrors().some((item) => item.includes('do not match')));
    process.env.STRIPE_PUBLISHABLE_KEY = 'sk_test_not_public';
    assert.ok(stripeConfigurationErrors().some((item) => item.includes('cannot be used')));
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_test_frozen';
    assert.ok(stripeConfigurationErrors().some((item) => item.includes('must be removed')));
  } finally { process.env = saved; }
});
test('role grants are least-privilege and do not let kiosk or auditors mutate records', () => {
  assert.equal(roleHasPermission('administrator', 'staff:write'), true);
  assert.equal(roleHasPermission('clinical_staff', 'billing:write'), false);
  assert.equal(roleHasPermission('billing_staff', 'appointments:write'), false);
  assert.equal(roleHasPermission('auditor', 'audit:read'), true);
  assert.equal(roleHasPermission('auditor', 'patients:write'), false);
  assert.deepEqual(permissionsForRole('kiosk_device'), ['kiosk:check-in']);
});

test('clinical production fails closed until external controls and secret delivery are configured', () => {
  const saved = { ...process.env };
  try {
    process.env = { ...saved, NODE_ENV: 'production', APP_DEPLOYMENT_MODE: 'clinical-production' };
    const errors = productionReadinessErrors();
    assert.ok(errors.some((item) => item.includes('identity provider')));
    assert.ok(errors.some((item) => item.includes('monitoring')));
    assert.ok(errors.some((item) => item.includes('off-site')));
    assert.ok(errors.some((item) => item.includes('systemd credentials')));
  } finally { process.env = saved; }
});

test('off-site backup units use systemd credentials and include retention, checks, alerts, and restore drills', () => {
  const root = process.cwd();
  const service = readFileSync(path.join(root, 'deploy/server/aven-offsite-backup.service'), 'utf8');
  const backup = readFileSync(path.join(root, 'deploy/server/offsite-backup.sh'), 'utf8');
  const drill = readFileSync(path.join(root, 'deploy/server/offsite-restore-drill.sh'), 'utf8');
  assert.match(service, /LoadCredential=restic_password/);
  assert.match(backup, /--keep-daily/);
  assert.match(backup, /restic check --read-data-subset/);
  assert.match(backup, /OFFSITE_BACKUP_FAILED/);
  assert.match(drill, /restic restore latest/);
  assert.match(drill, /--network none/);
});
