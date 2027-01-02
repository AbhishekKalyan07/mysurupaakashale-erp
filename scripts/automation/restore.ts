import './env';
import { enforceEmulatorGuard } from '@/shared/lib/environmentGuard.node';
import { ensureAdminFirestoreForAutomation } from './auth';
import { getApps } from 'firebase-admin/app';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import * as fs from 'fs';
import * as path from 'path';
import { sha256Hex, type BackupManifest } from './backupCrypto';

export function verifyBackupManifest(
  backupJsonRaw: string,
  manifest: BackupManifest,
  expectedFilename: string,
): void {
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.files)) {
    throw new Error('❌ BLOCKED: Unsupported or malformed backup manifest schemaVersion.');
  }
  const entry = manifest.files.find((f) => f.filename === expectedFilename);
  if (!entry) {
    throw new Error(`❌ BLOCKED: Backup file "${expectedFilename}" not listed in manifest.`);
  }
  const actualHash = sha256Hex(backupJsonRaw);
  if (actualHash !== entry.sha256) {
    throw new Error(
      `❌ BLOCKED: SHA-256 checksum mismatch for "${expectedFilename}" (expected ${entry.sha256}, got ${actualHash}).`,
    );
  }
}

export function assertSafeRestoreTarget(
  args: string[] = process.argv.slice(2),
): { confirmProd: boolean; targetProject: string } {
  const confirmProd = args.includes('--confirm-production');
  const projectArg = args.find((a) => a.startsWith('--project='));
  const targetProject = projectArg ? projectArg.split('=')[1]?.trim() : '';

  if (!confirmProd) {
    enforceEmulatorGuard();
    return { confirmProd: false, targetProject };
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

  return { confirmProd: true, targetProject };
}

export function resolveAdminFirestoreProjectId(adminDb: unknown): string | undefined {
  const dbObj = adminDb as {
    projectId?: unknown;
    _projectId?: unknown;
    _settings?: { projectId?: unknown };
    app?: { options?: { projectId?: unknown } };
  } | null;

  const candidates = [
    dbObj?.projectId,
    dbObj?._projectId,
    dbObj?._settings?.projectId,
    dbObj?.app?.options?.projectId,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }

  for (const app of getApps()) {
    const optPid = app.options?.projectId;
    if (typeof optPid === 'string' && optPid.trim()) {
      return optPid.trim();
    }
    const credPid = (app.options?.credential as { projectId?: unknown } | undefined)?.projectId;
    if (typeof credPid === 'string' && credPid.trim()) {
      return credPid.trim();
    }
  }

  return undefined;
}

export function assertResolvedAdminProject(
  adminDb: unknown,
  targetProject: string,
): void {
  const resolvedProject = resolveAdminFirestoreProjectId(adminDb);
  if (!resolvedProject || resolvedProject !== targetProject) {
    throw new Error(
      `❌ BLOCKED: Resolved Admin Firestore project "${resolvedProject ?? '(unknown)'}" does not match --project=${targetProject}.`,
    );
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

export async function restoreBackupData(
  adminDb: Pick<Firestore, 'batch' | 'collection'>,
  data: Record<string, any[]>,
): Promise<void> {
  for (const [collectionName, documents] of Object.entries(data)) {
    const docs = documents as any[];
    console.log(`Restoring ${docs.length} documents to collection: ${collectionName}`);
    const subParts = collectionName.includes('/*/') ? collectionName.split('/*/') : null;

    const BATCH_SIZE = 400;
    for (let i = 0; i < docs.length; i += BATCH_SIZE) {
      const batchDocs = docs.slice(i, i + BATCH_SIZE);
      const batch = adminDb.batch();

      batchDocs.forEach((docData) => {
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
}

/**
 * Script to restore a Firebase Firestore backup JSON.
 * Defaults to emulator-only via enforceEmulatorGuard().
 * Production restore requires: --confirm-production --project=<projectId>
 *
 * Usage: npx vite-node --script scripts/automation/restore.ts path/to/backup.json [--confirm-production --project=<id>]
 */
export async function runRestore(argv: string[] = process.argv.slice(2)) {
  const filePath = argv.find((a) => !a.startsWith('--'));
  if (!filePath) {
    console.error('Usage: npx vite-node --script scripts/automation/restore.ts <path-to-backup.json> [--confirm-production --project=<id>]');
    process.exit(1);
  }

  const { confirmProd, targetProject } = assertSafeRestoreTarget(argv);

  try {
    console.log('--- Starting Database Restore (Admin SDK) ---');
    const adminDb = ensureAdminFirestoreForAutomation();
    if (confirmProd) {
      assertResolvedAdminProject(adminDb, targetProject);
    }

    const rawJson = fs.readFileSync(filePath, 'utf-8');
    const manifestArg = argv.find((a) => a.startsWith('--manifest='));
    const requireManifest = argv.includes('--require-manifest');
    if (manifestArg || requireManifest) {
      const manifestPath = manifestArg ? manifestArg.split('=')[1]?.trim() : '';
      if (!manifestPath) {
        throw new Error('❌ BLOCKED: --require-manifest requires --manifest=<path>.');
      }
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as BackupManifest;
      verifyBackupManifest(rawJson, manifest, path.basename(filePath));
      console.log(`Manifest SHA-256 verified for ${path.basename(filePath)}.`);
    }

    const data = JSON.parse(rawJson);
    console.log(`Loaded backup with ${Object.keys(data).length} collections.`);

    await restoreBackupData(adminDb, data);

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
