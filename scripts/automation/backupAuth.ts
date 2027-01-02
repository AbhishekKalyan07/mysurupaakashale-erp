import './env';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { getAuth } from 'firebase-admin/auth';
import { getTodayInTimezone } from '@/shared/lib/date';
import { ensureAdminFirestoreForAutomation } from './auth';

export interface ExportedAuthUser {
  uid: string;
  email: string | null;
  phoneNumber: string | null;
  emailVerified: boolean;
  disabled: boolean;
  displayName: string | null;
  customClaims: Record<string, unknown> | null;
  providerIds: string[];
  creationTime: string | null;
  lastSignInTime: string | null;
}

/**
 * Exports Firebase Auth user metadata (explicitly excluding password hashes/salts)
 * so disaster recovery can reconcile UIDs, roles/claims, and contact records.
 */
export async function exportAuthUsersMetadata(backupDir: string): Promise<{
  filename: string;
  userCount: number;
  jsonString: string;
}> {
  ensureAdminFirestoreForAutomation();
  const adminAuth = getAuth();
  const users: ExportedAuthUser[] = [];
  let pageToken: string | undefined;

  do {
    const page = await adminAuth.listUsers(1000, pageToken);
    for (const u of page.users) {
      users.push({
        uid: u.uid,
        email: u.email ?? null,
        phoneNumber: u.phoneNumber ?? null,
        emailVerified: Boolean(u.emailVerified),
        disabled: Boolean(u.disabled),
        displayName: u.displayName ?? null,
        customClaims: (u.customClaims as Record<string, unknown>) ?? null,
        providerIds: u.providerData.map((p) => p.providerId),
        creationTime: u.metadata.creationTime ?? null,
        lastSignInTime: u.metadata.lastSignInTime ?? null,
      });
    }
    pageToken = page.pageToken;
  } while (pageToken);

  const now = new Date();
  const istTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
    .format(now)
    .replace(/:/g, '-');
  const filename = `auth_backup_${getTodayInTimezone('Asia/Kolkata', now)}_${istTime}.json`;
  const jsonString = JSON.stringify({ schemaVersion: 1, exportedAtIst: `${getTodayInTimezone('Asia/Kolkata', now)} ${istTime}`, users }, null, 2);

  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }
  fs.writeFileSync(path.join(backupDir, filename), jsonString, 'utf-8');
  return { filename, userCount: users.length, jsonString };
}
