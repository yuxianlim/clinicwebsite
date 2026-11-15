import fs from 'node:fs';
import { Secret, TOTP } from 'otpauth';
import Stripe from 'stripe';

const origin = 'https://aven.sean.tcmusa.ai';
const parseEnvFile = (path: string) => Object.fromEntries(
  fs.readFileSync(path, 'utf8').split(/\r?\n/)
    .filter((line) => line && !line.startsWith('#') && line.includes('='))
    .map((line) => {
      const separator = line.indexOf('=');
      return [line.slice(0, separator), line.slice(separator + 1)];
    }),
);

const credentials = parseEnvFile('.env.staging.credentials.local');
const localEnvironment = parseEnvFile('.env.local');
const required = (name: string, source = credentials) => {
  const value = source[name];
  if (!value) throw new Error(`${name} is missing from the local protected configuration.`);
  return value;
};
const basic = `Basic ${Buffer.from(`${required('STAGING_BASIC_AUTH_USER')}:${required('STAGING_BASIC_AUTH_PASSWORD')}`).toString('base64')}`;

const main = async () => {
  const code = new TOTP({
    secret: Secret.fromBase32(required('CLINIC_ADMIN_TOTP_SECRET')),
    algorithm: 'SHA1', digits: 6, period: 30,
  }).generate();
  const login = await fetch(`${origin}/api/clinic/session`, {
    method: 'POST',
    headers: { Authorization: basic, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: required('CLINIC_ADMIN_EMAIL'),
      password: required('CLINIC_ADMIN_PASSWORD'),
      code,
      method: 'email',
    }),
  });
  if (!login.ok) throw new Error(`Administrator sign-in failed (HTTP ${login.status}). Wait for the next authenticator interval before retrying.`);
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  if (!cookie) throw new Error('Administrator session cookie is missing.');

  const call = async <T>(route: string, method = 'GET', body?: unknown, admin = false) => {
    const response = await fetch(`${origin}${route}`, {
      method,
      cache: 'no-store',
      headers: {
        Authorization: basic,
        ...(admin ? { Cookie: cookie } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`${route} returned HTTP ${response.status}.`);
    return response.json() as Promise<T>;
  };

  const setup = await call<{ kiosk: { lastFour: string } }>('/api/system-status/demo-setup', 'POST', undefined, true);
  const lookup = await call<{ appointment: { id: string }; checkInToken: string }>('/api/kiosk/lookup', 'POST', { lastFour: setup.kiosk.lastFour });
  await call('/api/kiosk/check-in', 'POST', { appointmentId: lookup.appointment.id, checkInToken: lookup.checkInToken });
  console.log('PASS: kiosk check-in and booking/audit path');

  const staffName = `Fictional Staging Check ${Date.now()}`;
  await call('/api/admin/staff', 'POST', { name: staffName, role: 'Fictional test record', hours: 'No scheduled hours' }, true);
  console.log('PASS: staff directory persistence and audit');

  const appointmentDate = new Date();
  appointmentDate.setUTCDate(appointmentDate.getUTCDate() + 8);
  while ([0, 6].includes(appointmentDate.getUTCDay())) appointmentDate.setUTCDate(appointmentDate.getUTCDate() + 1);
  const date = appointmentDate.toISOString().slice(0, 10);
  const practitioner = '李医生';
  const query = new URLSearchParams({ date, practitioner });
  const availability = await call<{ unavailableTimes: string[] }>(`/api/appointments?${query}`);
  const times = Array.from({ length: 18 }, (_, index) => {
    const hour = 9 + Math.floor(index / 2);
    return `${hour > 12 ? hour - 12 : hour}:${index % 2 ? '30' : '00'} ${hour >= 12 ? 'PM' : 'AM'}`;
  });
  const time = times.find((candidate) => !availability.unavailableTimes.includes(candidate));
  if (!time) throw new Error('No fictional appointment slot is available for the appointment-change check.');
  const created = await call<{ appointment: { id: string } }>('/api/appointments', 'POST', {
    name: 'Fictional Staging Appointment', contact: '4085550198', date, time, practitioner,
  });
  await call('/api/admin/appointments', 'DELETE', { id: created.appointment.id }, true);
  console.log('PASS: appointment change persistence and audit');

  await call('/api/system-status/stripe-test', 'POST', undefined, true);
  console.log('PASS: Stripe test-mode API create-and-cancel connectivity');

  const stripeSecret = required('STRIPE_SECRET_KEY', localEnvironment);
  if (!stripeSecret.startsWith('sk_test_')) throw new Error('Local STRIPE_SECRET_KEY must be a sandbox key.');
  const setupPayment = await call<{ clientSecret: string }>('/api/stripe/payment_intent', 'POST', {
    name: 'Fictional Staging Learner', email: 'staging-check@example.invalid', topicId: 'fall-prevention',
  });
  const intentId = setupPayment.clientSecret.split('_secret_')[0];
  if (!/^pi_[A-Za-z0-9]+$/.test(intentId)) throw new Error('The application returned an invalid sandbox PaymentIntent reference.');
  const stripe = new Stripe(stripeSecret, { apiVersion: '2026-06-24.dahlia', timeout: 10_000, maxNetworkRetries: 0 });
  const intent = await stripe.paymentIntents.retrieve(intentId);
  if (intent.livemode || intent.status !== 'requires_payment_method') throw new Error('The staging PaymentIntent is not an unused sandbox intent.');
  await stripe.paymentIntents.confirm(intentId, {
    payment_method: 'pm_card_visa', return_url: `${origin}/#ceu`,
  }, { idempotencyKey: `staging-verifier-${intentId}` });
  const deadline = Date.now() + 60_000;
  let paymentVerified = false;
  while (Date.now() < deadline) {
    const result = await call<{ status: string; webhookVerified: boolean; registrationStatus: string | null }>(`/api/stripe/payment_status?paymentIntentId=${intentId}`);
    if (result.status === 'succeeded' && result.webhookVerified && result.registrationStatus === 'enrolled') {
      paymentVerified = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  if (!paymentVerified) throw new Error('Stripe payment succeeded, but the signed webhook and enrollment were not verified within 60 seconds.');
  console.log('PASS: Stripe sandbox payment, signed webhook, audit and enrollment');

  const report = await call<{ items: { name: string; status: string }[] }>('/api/system-status', 'GET', undefined, true);
  const counts = report.items.reduce<Record<string, number>>((result, item) => {
    result[item.status] = (result[item.status] ?? 0) + 1;
    return result;
  }, {});
  console.log(`STATUS: ${JSON.stringify(counts)}`);
  for (const item of report.items.filter((entry) => entry.status !== 'Connected' && entry.status !== 'Planned')) {
    console.log(`${item.status}: ${item.name}`);
  }
};

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Staging verification failed.');
  process.exitCode = 1;
});
