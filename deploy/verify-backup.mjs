import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

const directory = process.argv[2];
if (!directory || process.argv.length !== 3) throw new Error('Usage: node verify-backup.mjs <snapshot-directory>');
const manifest = JSON.parse(readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
if (manifest.restoredAndVerified !== true || !Array.isArray(manifest.files) || manifest.files.length < 2) throw new Error('Backup manifest is invalid.');
for (const entry of manifest.files) {
  if (!entry || typeof entry.name !== 'string' || !/^[A-Za-z]+\.sqlite$/.test(entry.name) || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw new Error('Backup manifest entry is invalid.');
  const file = path.join(directory, entry.name);
  const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (digest !== entry.sha256) throw new Error(`${entry.name} checksum mismatch.`);
  const database = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = database.prepare('PRAGMA integrity_check').all();
    if (rows.length !== 1 || Object.values(rows[0])[0] !== 'ok') throw new Error(`${entry.name} integrity check failed.`);
  } finally { database.close(); }
}
console.log(`Verified ${manifest.files.length} encrypted off-site database snapshots.`);
