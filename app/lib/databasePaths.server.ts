import path from 'node:path';

export const officialDatabaseRequired = () => process.env.CLINIC_REQUIRE_OFFICIAL_DATABASE === 'true';

const unsafeDirectoryNames = new Set(['.data', 'test', 'tests', 'tmp', 'temp', 'practice']);

export const databasePath = (environmentName: string, defaultFileName: string): string => {
  const configured = process.env[environmentName]?.trim();
  if (!configured) {
    if (officialDatabaseRequired()) throw new Error(`${environmentName} is required for the official database deployment.`);
    return path.join(process.cwd(), '.data', defaultFileName);
  }

  const resolved = path.resolve(configured);
  if (!officialDatabaseRequired()) return resolved;
  if (!path.isAbsolute(configured)) throw new Error(`${environmentName} must be an absolute path.`);

  const officialDirectory = process.env.CLINIC_OFFICIAL_DATABASE_DIR?.trim();
  if (!officialDirectory || !path.isAbsolute(officialDirectory)) {
    throw new Error('CLINIC_OFFICIAL_DATABASE_DIR must be an absolute path.');
  }
  const root = path.resolve(officialDirectory);
  const relative = path.relative(root, resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`${environmentName} must name a database file inside CLINIC_OFFICIAL_DATABASE_DIR.`);
  }
  const segments = relative.split(path.sep).map((segment) => segment.toLowerCase());
  if (segments.some((segment) => unsafeDirectoryNames.has(segment))) {
    throw new Error(`${environmentName} cannot point to a test, temporary, practice, or fallback directory.`);
  }
  if (path.basename(resolved) !== defaultFileName) {
    throw new Error(`${environmentName} must use the approved official filename ${defaultFileName}.`);
  }
  return resolved;
};

export const officialDatabaseConfiguration = () => {
  const configuration = {
    audit: databasePath('AUDIT_LOG_DB_PATH', 'clinic-audit.sqlite'),
    appointments: databasePath('CLINIC_APPOINTMENTS_DB_PATH', 'clinic-appointments.sqlite'),
    auth: databasePath('CLINIC_AUTH_DB_PATH', 'clinic-auth.sqlite'),
    loginLimits: databasePath('CLINIC_LOGIN_RATE_LIMIT_DB_PATH', 'clinic-login-limits.sqlite'),
    kioskLimits: databasePath('KIOSK_RATE_LIMIT_DB_PATH', 'clinic-rate-limits.sqlite'),
  };
  if (new Set(Object.values(configuration)).size !== Object.keys(configuration).length) {
    throw new Error('Official database paths must be distinct.');
  }
  return configuration;
};
