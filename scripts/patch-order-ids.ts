// Defaults to emulator-only via enforceEmulatorGuard().
// Production execution requires: --confirm-production --project=<projectId>
// Do NOT run against production unless performing a deliberate one-time migration.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { enforceEmulatorGuard } from '../src/shared/lib/environmentGuard.node';

dotenv.config({ path: path.resolve(__dirname, '../.env.local') });

function resolveTargetMode(): { isEmulator: boolean; projectId?: string } {
  const args = process.argv.slice(2);
  const confirmProd = args.includes('--confirm-production');
  const projectArg = args.find((a) => a.startsWith('--project='));
  const targetProject = projectArg ? projectArg.split('=')[1]?.trim() : '';

  if (!confirmProd) {
    enforceEmulatorGuard();
    return { isEmulator: true, projectId: process.env.VITE_FIREBASE_PROJECT_ID || 'demo-test' };
  }

  if (!targetProject || targetProject.includes('demo') || targetProject.includes('test')) {
    console.error('❌ BLOCKED: --confirm-production requires a valid non-test --project=<projectId>.');
    process.exit(1);
  }
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    console.error('❌ BLOCKED: Unset FIRESTORE_EMULATOR_HOST / FIREBASE_AUTH_EMULATOR_HOST before running --confirm-production.');
    process.exit(1);
  }
  const envProject = process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;
  if (envProject && envProject !== targetProject) {
    console.error(`❌ BLOCKED: --project=${targetProject} does not match configured project "${envProject}".`);
    process.exit(1);
  }
  return { isEmulator: false, projectId: targetProject };
}

const target = resolveTargetMode();

if (target.isEmulator) {
  initializeApp({ projectId: target.projectId });
} else {
  // IMPORTANT: Requires a service account key at scripts/serviceAccountKey.json
  const serviceAccount = require('./serviceAccountKey.json');
  if (serviceAccount.project_id && serviceAccount.project_id !== target.projectId) {
    console.error(`❌ BLOCKED: serviceAccountKey.json project_id "${serviceAccount.project_id}" != --project=${target.projectId}`);
    process.exit(1);
  }
  initializeApp({
    credential: cert(serviceAccount),
    projectId: target.projectId,
  });
}

const db = getFirestore();

async function run() {
  const snapshot = await db.collection('orders').get();
  const BATCH_SIZE = 400;
  let batch = db.batch();
  let batchOps = 0;
  let count = 0;

  for (const doc of snapshot.docs) {
    const data = doc.data();
    if (!data.displayId) {
      const newDisplayId = `ORD-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
      batch.update(doc.ref, { displayId: newDisplayId });
      batchOps++;
      count++;
      if (batchOps >= BATCH_SIZE) {
        await batch.commit();
        batch = db.batch();
        batchOps = 0;
      }
    }
  }

  if (batchOps > 0) {
    await batch.commit();
  }
  if (count > 0) {
    console.log(`Successfully patched ${count} orders with a displayId!`);
  } else {
    console.log('No orders needed patching.');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
