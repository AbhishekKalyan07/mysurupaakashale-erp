// src/shared/lib/environmentGuard.node.ts
/**
 * Node-only environment guard for seed / test / wipe scripts.
 *
 * Call enforceEmulatorGuard() as the FIRST statement of every script that
 * can write or delete Firebase data.  The guard aborts the process (exit 1)
 * unless ALL of the following conditions are satisfied:
 *
 *   1. FIRESTORE_EMULATOR_HOST   is set  (e.g. 127.0.0.1:8080)
 *   2. FIREBASE_AUTH_EMULATOR_HOST is set (e.g. 127.0.0.1:9099)
 *   3. The target project ID contains "demo" or "test"
 *   4. No production service-account credentials are present in the environment
 *
 * This file must NEVER be imported by browser / Vite code.
 */

export const ALLOWED_EMULATOR_PROJECT_IDS = new Set([
  'demo-test',
  'demo-paakashale',
  'mysuru-test',
]);

const LOCALHOST_HOST_PORT_REGEX = /^(localhost|127\.0\.0\.1|\[::1\]):(\d{1,5})$/;

function isValidLocalhostEmulatorHost(host: string): boolean {
  const match = LOCALHOST_HOST_PORT_REGEX.exec(host.trim());
  if (!match) return false;
  const port = Number(match[2]);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export interface EnforceEmulatorGuardOptions {
  requireClientEmulatorFlag?: boolean;
}

export function enforceEmulatorGuard(
  options: EnforceEmulatorGuardOptions = {},
): void {
  const firestoreEmu = process.env.FIRESTORE_EMULATOR_HOST;
  const authEmu = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const projectId =
    process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;

  const errors: string[] = [];

  // Both emulator host vars must be present and strictly localhost-bound
  if (!firestoreEmu) {
    errors.push(
      'FIRESTORE_EMULATOR_HOST is not set (expected e.g. 127.0.0.1:8080)'
    );
  } else if (!isValidLocalhostEmulatorHost(firestoreEmu)) {
    errors.push(
      `FIRESTORE_EMULATOR_HOST "${firestoreEmu}" must be a localhost/127.0.0.1/[::1]:<port> address`
    );
  }

  if (!authEmu) {
    errors.push(
      'FIREBASE_AUTH_EMULATOR_HOST is not set (expected e.g. 127.0.0.1:9099)'
    );
  } else if (!isValidLocalhostEmulatorHost(authEmu)) {
    errors.push(
      `FIREBASE_AUTH_EMULATOR_HOST "${authEmu}" must be a localhost/127.0.0.1/[::1]:<port> address`
    );
  }

  if (
    options.requireClientEmulatorFlag &&
    process.env.VITE_USE_FIREBASE_EMULATORS !== 'true'
  ) {
    errors.push(
      'VITE_USE_FIREBASE_EMULATORS is not set to "true" — client SDK would connect to production instead of emulators'
    );
  }

  // Fail closed when project ID is unset or not in the exact emulator allowlist
  if (!projectId || !projectId.trim()) {
    errors.push(
      'VITE_FIREBASE_PROJECT_ID (or FIREBASE_PROJECT_ID) is unset — failing closed'
    );
  } else if (!ALLOWED_EMULATOR_PROJECT_IDS.has(projectId.trim())) {
    errors.push(
      `Project ID "${projectId}" is not in the allowlisted emulator projects (${Array.from(ALLOWED_EMULATOR_PROJECT_IDS).join(', ')})`
    );
  }

  // Reject production service-account credentials in the environment
  if (
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS
  ) {
    errors.push(
      'Production credentials detected (FIREBASE_SERVICE_ACCOUNT_KEY or GOOGLE_APPLICATION_CREDENTIALS). ' +
        'Remove them before running seed/test scripts.'
    );
  }

  if (errors.length > 0) {
    console.error(
      '\n🚫  BLOCKED: This script cannot run outside the Firebase Emulator.\n'
    );
    errors.forEach((e) => console.error(`   ✗  ${e}`));
    console.error(
      '\n   Start emulators:  npm run emulators:start\n' +
        '   Then export the required env vars and re-run the script.\n'
    );
    process.exit(1);
  }

  console.log(
    `✅  Emulator guard passed — targeting project "${projectId ?? '(unset)'}" ` +
      `via Firestore@${firestoreEmu} Auth@${authEmu}`
  );
}
