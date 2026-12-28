import { enforceEmulatorGuard } from '../src/shared/lib/environmentGuard.node';

async function main() {
  process.env.VITE_USE_FIREBASE_EMULATORS = 'true';
  enforceEmulatorGuard({ requireClientEmulatorFlag: true });

  const date = process.argv[2];
  if (!date) {
    console.error("Missing date argument");
    process.exit(1);
  }

  await import('./automation/env');
  const { auth } = await import('../src/shared/lib/firebase');
  const { signInWithEmailAndPassword } = await import('firebase/auth');
  const { orderService } = await import('../src/shared/services/business/orderService');

  // Authenticate as Admin so Firestore operations are fully authorized
  const testPass = process.env.TEST_USER_PASSWORD;
  if (!testPass || !testPass.trim()) {
    console.error('BLOCKED: TEST_USER_PASSWORD must be set in the environment.');
    process.exit(1);
  }
  await signInWithEmailAndPassword(auth, 'admin@test.com', testPass);
  console.log(`[generateDailyOrdersForDate] Authenticated as admin@test.com`);

  console.log(`[generateDailyOrdersForDate] Generating orders for ${date}...`);
  const result = await orderService.generateDailyOrders(date);
  console.log(`[generateDailyOrdersForDate] Result:`, JSON.stringify(result));
  process.exit(0);
}

main().catch((err) => {
  console.error("[generateDailyOrdersForDate] Failed:", err);
  process.exit(1);
});
