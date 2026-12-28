import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { enforceEmulatorGuard } from '../src/shared/lib/environmentGuard.node';

process.env.FIRESTORE_EMULATOR_HOST =
  process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST =
  process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';

enforceEmulatorGuard();

const projectId =
  process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;

if (!getApps().length) {
  initializeApp({ projectId });
}

const db = getFirestore();
const auth = getAuth();

async function check() {
  try {
    const user = await auth.getUserByEmail('admin@mysuru.com');
    console.log('Admin UID:', user.uid);
    const doc = await db.collection('users').doc(user.uid).get();
    if (doc.exists) {
      const data = doc.data();
      console.log('Doc exists!', {
        role: data?.role ?? null,
        isActive: data?.isActive ?? true,
      });
    } else {
      console.log('Doc DOES NOT EXIST for uid:', user.uid);
    }
  } catch (e) {
    console.error('Error:', e);
  }
}
check();
