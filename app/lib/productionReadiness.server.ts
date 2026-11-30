import { administratorAuthenticationConfigured } from './adminAuthentication.server';
import { stripeConfigurationErrors } from './stripeConfiguration.server';

const configured = (name: string, minimum = 1) => {
  const value = process.env[name]?.trim() ?? '';
  return value.length >= minimum && !value.startsWith('REPLACE_');
};
export const productionReadinessErrors = () => {
  if (process.env.NODE_ENV !== 'production' || process.env.APP_DEPLOYMENT_MODE !== 'clinical-production') return [];
  const errors: string[] = [];
  if (!administratorAuthenticationConfigured()) errors.push('Administrator password, TOTP, session secret, and authentication database are required.');
  if (!configured('PATIENT_IDENTITY_ISSUER') || !configured('PATIENT_IDENTITY_AUDIENCE')) errors.push('A verified patient identity provider is required.');
  if (!configured('MONITORING_INGEST_URL') || !configured('MONITORING_BEARER_TOKEN', 32)) errors.push('External monitoring delivery is required.');
  if (!configured('OFFSITE_BACKUP_REPOSITORY') || process.env.OFFSITE_BACKUP_VERIFIED !== 'true') errors.push('Encrypted off-site backup and a recorded restore drill are required.');
  if (process.env.SECRET_DELIVERY_METHOD !== 'systemd-credentials') errors.push('Production secrets must be delivered through systemd credentials.');
  if (process.env.CLINIC_REQUIRE_OFFICIAL_DATABASE !== 'true') errors.push('Official database protection is required.');
  errors.push(...stripeConfigurationErrors());
  return errors;
};

export const assertProductionReady = () => {
  const errors = productionReadinessErrors();
  if (errors.length) throw new Error(`Clinical production readiness failed: ${errors.join(' ')}`);
};
