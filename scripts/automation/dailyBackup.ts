import './env';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { getTodayInTimezone } from '@/shared/lib/date';
import { authenticateForAutomation } from './auth';
import { automationService } from '@/shared/services/firestore/automationService';
import { exportAuthUsersMetadata } from './backupAuth';
import { sha256Hex, type BackupManifest } from './backupCrypto';

async function runDailyBackup() {
  const todayIst = getTodayInTimezone('Asia/Kolkata');
  const backupDir = path.resolve(process.cwd(), 'backup');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }

  console.log(`--- Starting Daily Backup (${todayIst} IST) ---`);
  await authenticateForAutomation();

  const dbBackup = await automationService.exportDatabaseBackup();
  const dbPath = path.join(backupDir, dbBackup.filename);
  fs.writeFileSync(dbPath, dbBackup.jsonString, 'utf-8');

  const authBackup = await exportAuthUsersMetadata(backupDir);

  const manifest: BackupManifest = {
    schemaVersion: 1,
    createdAtIst: new Date().toISOString(),
    projectId: process.env.VITE_FIREBASE_PROJECT_ID || 'unknown',
    encryption: 'aes-256-gcm',
    collections: dbBackup.collections,
    files: [
      {
        filename: dbBackup.filename,
        sha256: sha256Hex(dbBackup.jsonString),
        bytes: Buffer.byteLength(dbBackup.jsonString, 'utf-8'),
        kind: 'firestore',
        recordCount: dbBackup.totalDocuments,
      },
      {
        filename: authBackup.filename,
        sha256: sha256Hex(authBackup.jsonString),
        bytes: Buffer.byteLength(authBackup.jsonString, 'utf-8'),
        kind: 'auth',
        recordCount: authBackup.userCount,
      },
    ],
  };

  const manifestPath = path.join(backupDir, `manifest_${dbBackup.timestamp}.json`);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');

  console.log(
    `Daily backup ready: ${dbBackup.totalDocuments} Firestore docs, ${authBackup.userCount} Auth users, manifest written to ${manifestPath}.`,
  );
  process.exit(0);
}

runDailyBackup().catch((err) => {
  console.error('Daily Backup Failed:', err);
  process.exit(1);
});
