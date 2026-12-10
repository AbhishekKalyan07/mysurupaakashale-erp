import { enforceEmulatorGuard } from '@/shared/lib/environmentGuard.node';

async function main() {
  const args = process.argv.slice(2);
  const confirmProd = args.includes('--confirm-production');
  const projectArg = args.find((a) => a.startsWith('--project='));
  const targetProject = projectArg ? projectArg.split('=')[1]?.trim() : '';

  if (!confirmProd) {
    process.env.VITE_USE_FIREBASE_EMULATORS = 'true';
    enforceEmulatorGuard({ requireClientEmulatorFlag: true });
  } else if (!targetProject || targetProject.includes('demo') || targetProject.includes('test')) {
    console.error('❌ BLOCKED: --confirm-production requires a valid non-test --project=<projectId>.');
    process.exit(1);
  } else if (
    process.env.FIRESTORE_EMULATOR_HOST ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST ||
    process.env.VITE_USE_FIREBASE_EMULATORS === 'true'
  ) {
    console.error('❌ BLOCKED: Unset emulator flags and host vars before running --confirm-production.');
    process.exit(1);
  } else if ((process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID) !== targetProject) {
    console.error(`❌ BLOCKED: --project=${targetProject} does not match configured project ID.`);
    process.exit(1);
  }

  await import('./env');
  const { authenticateForAutomation } = await import('./auth');
  const { getDocs, collection, setDoc, doc } = await import('firebase/firestore');
  const { db } = await import('@/shared/lib/firebase');

  try {
    console.log('--- Starting userPhones Backfill ---');
    await authenticateForAutomation();

    console.log('Fetching all users...');
    const usersSnap = await getDocs(collection(db, 'users'));
    const users = usersSnap.docs.map(d => ({ id: d.id, ...d.data() }));

    console.log(`Found ${users.length} users. Migrating phones...`);

    let successCount = 0;
    let skipCount = 0;

    for (const user of users) {
      if ((user as any).phone) {
        try {
          await setDoc(doc(db, 'userPhones', (user as any).phone), { uid: user.id });
          successCount++;
        } catch (err) {
          console.error(`Failed to migrate phone for user ${user.id}:`, err);
        }
      } else {
        skipCount++;
      }
    }

    console.log(`Completed. Migrated: ${successCount}. Skipped (no phone): ${skipCount}.`);
    process.exit(0);
  } catch (error) {
    console.error('Backfill failed:', error);
    process.exit(1);
  }
}

main();
