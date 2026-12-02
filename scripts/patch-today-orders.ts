// ⚠️  PRODUCTION MIGRATION SCRIPT — targets real Firestore via serviceAccountKey.json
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
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()); // 'YYYY-MM-DD' in IST
  console.log(`Patching orders for date: ${today}`);
  
  const ordersSnap = await db.collection('orders').where('date', '==', today).where('source', '==', 'subscription').get();
  
  const plansSnap = await db.collection('mealPlans').get();
  const mealPlans = plansSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));

  const subsSnap = await db.collection('subscriptions').get();
  const subscriptions = new Map(subsSnap.docs.map(doc => [doc.id, { id: doc.id, ...doc.data() }]));

  const BATCH_SIZE = 400;
  let batch = db.batch();
  let batchOps = 0;
  let count = 0;

  for (const doc of ordersSnap.docs) {
    const order = doc.data();
    const sub: any = subscriptions.get(order.subscriptionId);
    
    if (sub) {
      // 1. Fix price
      const price = Math.round((sub.pricePerDaySnapshot * (sub.quantity || 1)) / (sub.mealPreferences?.length || 1));
      
      // 2. Fix itemsLabel
      const pref = sub.mealPreferences?.find((p: any) => p.mealType === order.mealType);
      let optionLabel = '';
      if (pref && pref.selectedOptionId) {
        const plan: any = mealPlans.find((p: any) => p.id === sub.planId);
        if (plan) {
          const slot = plan.mealSlots?.find((s: any) => s.mealType === pref.mealType);
          const option = slot?.options?.find((o: any) => o.id === pref.selectedOptionId);
          if (option) optionLabel = ` (${option.label})`;
        }
      }
      const itemsLabel = `Subscription - ${order.mealType}${optionLabel}`;

      // Only update if different
      if (order.price !== price || order.itemsLabel !== itemsLabel) {
        batch.update(doc.ref, { price, itemsLabel });
        batchOps++;
        count++;
        if (batchOps >= BATCH_SIZE) {
          await batch.commit();
          batch = db.batch();
          batchOps = 0;
        }
      }
    }
  }

  if (batchOps > 0) {
    await batch.commit();
  }
  if (count > 0) {
    console.log(`Successfully patched ${count} orders!`);
  } else {
    console.log('No orders needed patching.');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
