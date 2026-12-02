import './env';
import { enforceEmulatorGuard } from '@/shared/lib/environmentGuard.node';
import { ensureAdminFirestoreForAutomation } from './auth';
import { Timestamp } from 'firebase-admin/firestore';
import * as fs from 'fs';

function assertSafeRestoreTarget(): void {
  const args = process.argv.slice(2);
  const confirmProd = args.includes('--confirm-production');
  const projectArg = args.find((a) => a.startsWith('--project='));
  const targetProject = projectArg ? projectArg.split('=')[1]?.trim() : '';

  if (!confirmProd) {
    enforceEmulatorGuard();
    return;
  }

  if (!targetProject) {
    console.error('❌ BLOCKED: --confirm-production requires --project=<projectId>.');
    process.exit(1);
  }
  if (targetProject.includes('demo') || targetProject.includes('test')) {
    console.error(`❌ BLOCKED: Refusing --confirm-production for non-production project "${targetProject}".`);
    process.exit(1);
  }
  if (
    process.env.FIRESTORE_EMULATOR_HOST ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST ||
    process.env.VITE_USE_FIREBASE_EMULATORS === 'true'
  ) {
    console.error('❌ BLOCKED: Unset emulator flags and host vars before running --confirm-production restore.');
    process.exit(1);
  }
  const envProject = process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;
  if (envProject && envProject !== targetProject) {
    console.error(`❌ BLOCKED: --project=${targetProject} does not match env project "${envProject}".`);
    process.exit(1);
  }
}

const MAX_TIMESTAMP_NANOS = 1_000_000_000;

function isValidTimestampFields(seconds: unknown, nanoseconds: unknown): boolean {
  return (
    typeof seconds === 'number' &&
    Number.isInteger(seconds) &&
    typeof nanoseconds === 'number' &&
    Number.isInteger(nanoseconds) &&
    nanoseconds >= 0 &&
    nanoseconds < MAX_TIMESTAMP_NANOS
  );
}

/**
 * Recursively converts serialized Firestore Timestamp JSON shapes back into
 * `Timestamp` instances so restored records satisfy `is timestamp` rules and
 * support `.toDate()` across the app.
 */
export function hydrateFirestoreTimestamps(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(hydrateFirestoreTimestamps);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }

  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj);

  if (
    keys.length === 3 &&
    obj.type === 'firestore/timestamp/1.0' &&
    isValidTimestampFields(obj.seconds, obj.nanoseconds)
  ) {
    return new Timestamp(obj.seconds as number, obj.nanoseconds as number);
  }

  if (
    keys.length === 2 &&
    'seconds' in obj &&
    'nanoseconds' in obj &&
    isValidTimestampFields(obj.seconds, obj.nanoseconds)
  ) {
    return new Timestamp(obj.seconds as number, obj.nanoseconds as number);
  }

  if (
    keys.length === 2 &&
    '_seconds' in obj &&
    '_nanoseconds' in obj &&
    isValidTimestampFields(obj._seconds, obj._nanoseconds)
  ) {
    return new Timestamp(obj._seconds as number, obj._nanoseconds as number);
  }

  const hydrated: Record<string, unknown> = {};
  for (const key of keys) {
    hydrated[key] = hydrateFirestoreTimestamps(obj[key]);
  }
  return hydrated;
}

/**
 * Script to restore a Firebase Firestore backup JSON.
 * Defaults to emulator-only via enforceEmulatorGuard().
 * Production restore requires: --confirm-production --project=<projectId>
 *
 * Usage: npx vite-node --script scripts/automation/restore.ts path/to/backup.json [--confirm-production --project=<id>]
 */
async function runRestore() {
  const filePath = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (!filePath) {
    console.error('Usage: npx vite-node --script scripts/automation/restore.ts <path-to-backup.json> [--confirm-production --project=<id>]');
    process.exit(1);
  }

  assertSafeRestoreTarget();

  try {
    console.log('--- Starting Database Restore (Admin SDK) ---');
    const adminDb = ensureAdminFirestoreForAutomation();

    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    console.log(`Loaded backup with ${Object.keys(data).length} collections.`);

    for (const [collectionName, documents] of Object.entries(data)) {
      const docs = documents as any[];
      console.log(`Restoring ${docs.length} documents to collection: ${collectionName}`);
      const subParts = collectionName.includes('/*/') ? collectionName.split('/*/') : null;

      const BATCH_SIZE = 400;
      for (let i = 0; i < docs.length; i += BATCH_SIZE) {
        const batchDocs = docs.slice(i, i + BATCH_SIZE);
        const batch = adminDb.batch();

        batchDocs.forEach(docData => {
          const id = docData.id;
          if (!id) return;
          if (subParts && subParts.length === 2) {
            const parentId = docData.parentId;
            if (!parentId) return;
            const ref = adminDb.collection(subParts[0]).doc(parentId).collection(subParts[1]).doc(id);
            const { id: _, parentId: __, ...rest } = docData;
            batch.set(ref, hydrateFirestoreTimestamps(rest) as Record<string, unknown>);
          } else {
            const ref = adminDb.collection(collectionName).doc(id);
            const { id: _, ...rest } = docData; // remove export id wrapper
            batch.set(ref, hydrateFirestoreTimestamps(rest) as Record<string, unknown>);
          }
        });

        await batch.commit();
        console.log(`  Committed batch ${i / BATCH_SIZE + 1}`);
      }
    }

    console.log('--- Database Restore Completed Successfully ---');
    process.exit(0);
  } catch (error) {
    console.error('Database Restore Failed:', error);
    process.exit(1);
  }
}

const isDirectCli =
  typeof process !== 'undefined' &&
  !process.env.VITEST &&
  Boolean(process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/automation/restore.ts'));

if (isDirectCli) {
  runRestore();
}
