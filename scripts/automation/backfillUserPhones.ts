import './env';
import { enforceEmulatorGuard } from '@/shared/lib/environmentGuard.node';
import { authenticateForAutomation } from './auth';
import { getDocs, collection, setDoc, doc } from 'firebase/firestore';
import { db } from '@/shared/lib/firebase';

const args = process.argv.slice(2);
const confirmProd = args.includes('--confirm-production');
const projectArg = args.find((a) => a.startsWith('--project='));
const targetProject = projectArg ? projectArg.split('=')[1]?.trim() : '';

if (!confirmProd) {
  enforceEmulatorGuard();
} else if (!targetProject || targetProject.includes('demo') || targetProject.includes('test')) {
  console.error('❌ BLOCKED: --confirm-production requires a valid non-test --project=<projectId>.');
  process.exit(1);
} else if ((process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID) !== targetProject) {
  console.error(`❌ BLOCKED: --project=${targetProject} does not match configured project ID.`);
  process.exit(1);
}

async function backfillUserPhones() {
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
      if (user.phone) {
        try {
          await setDoc(doc(db, 'userPhones', user.phone), { uid: user.id });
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

backfillUserPhones();
