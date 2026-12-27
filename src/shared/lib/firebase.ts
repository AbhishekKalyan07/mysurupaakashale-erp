/// <reference types="node" />
import { initializeApp, type FirebaseApp } from "firebase/app";
import {
  getAuth,
  connectAuthEmulator,
  setPersistence,
  browserLocalPersistence,
  type Auth,
} from "firebase/auth";
import {
  initializeAppCheck,
  ReCaptchaV3Provider,
  CustomProvider,
} from "firebase/app-check";
import {
  initializeFirestore,
  persistentLocalCache,
  memoryLocalCache,
  connectFirestoreEmulator,
  terminate,
  clearIndexedDbPersistence,
  waitForPendingWrites,
  setLogLevel,
  type Firestore,
} from "firebase/firestore";
import {
  connectStorageEmulator,
  type FirebaseStorage,
} from "firebase/storage";
import {
  getFunctions,
  connectFunctionsEmulator,
  type Functions,
} from "firebase/functions";
// Note: Messaging, Analytics, Performance, and RemoteConfig are dynamically
// imported in their respective helper functions below to significantly reduce
// the initial Javascript bundle size and improve Total Blocking Time (TBT).

// In Node/CI (automation scripts run via vite-node), import.meta.env properties
// may be undefined, so we fallback to process.env.
function getEnv(
  key: string,
  metaValue: any,
  required: boolean = true,
): string | undefined {
  const value =
    metaValue ??
    (typeof process !== "undefined" ? process.env[key] : undefined);
  if (required && !value) {
    throw new Error(
      `[config] Missing required environment variable: ${key}. Check your .env / deploy secrets against .env.example.`,
    );
  }
  return value;
}

const useEmulators =
  getEnv(
    "VITE_USE_FIREBASE_EMULATORS",
    import.meta.env.VITE_USE_FIREBASE_EMULATORS,
    false,
  ) === "true";

const isTestOrEmulator =
  useEmulators ||
  import.meta.env.MODE === "test" ||
  (typeof process !== "undefined" &&
    (process.env.NODE_ENV === "test" ||
      process.env.VITE_USE_FIREBASE_EMULATORS === "true"));

/**
 * Resolves the appropriate Firebase authDomain.
 *
 * Firebase Hosting automatically reverse-proxies /__/auth/* on every domain it serves,
 * including custom domains (e.g. app.mysurupaakashale.in) and the project's default
 * Firebase Hosting domains (<projectId>.web.app and <projectId>.firebaseapp.com).
 * When authDomain equals window.location.hostname, all auth cookie writes are first-party,
 * which eliminates third-party cookie blocking (ITP/CHIPS/DIPS) for signInWithRedirect.
 * getRedirectResult() on boot then retrieves the credential successfully.
 *
 * Only explicitly provisioned hostnames are allowed to prevent redirect_uri_mismatch
 * from unregistered or foreign-project domains being selected by a suffix check alone.
 */
export function resolveAuthDomain(): string {
  const configured = getEnv(
    "VITE_FIREBASE_AUTH_DOMAIN",
    import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    !isTestOrEmulator,
  );

  if (isTestOrEmulator) {
    return configured || "demo-test.firebaseapp.com";
  }

  if (
    import.meta.env.PROD &&
    typeof window !== "undefined" &&
    window.location.hostname
  ) {
    const hostname = window.location.hostname;

    // Derive the project's own .web.app domain from the configured authDomain.
    // e.g. configured = "my-project.firebaseapp.com" → webAppDomain = "my-project.web.app"
    // Both are auto-registered OAuth callback origins for the same Firebase project.
    let projectWebAppDomain: string | null = null;
    if (configured && configured.endsWith(".firebaseapp.com")) {
      const projectId = configured.slice(0, -".firebaseapp.com".length);
      projectWebAppDomain = `${projectId}.web.app`;
    }

    // Allow only explicitly provisioned hostnames whose OAuth redirect URIs
    // are registered in the Firebase / Google Cloud console for this project
    // and listed in firebase.json CSP frame-src.
    const isRegisteredProductionHost =
      hostname === "app.mysurupaakashale.in" ||
      (configured && hostname === configured) ||
      (projectWebAppDomain !== null && hostname === projectWebAppDomain);

    if (isRegisteredProductionHost) {
      return hostname;
    }
  }

  return configured || "demo-test.firebaseapp.com";
}

const firebaseConfig = {
  apiKey:
    getEnv(
      "VITE_FIREBASE_API_KEY",
      import.meta.env.VITE_FIREBASE_API_KEY,
      !isTestOrEmulator,
    ) || "fake-api-key",
  authDomain: resolveAuthDomain(),
  projectId:
    getEnv(
      "VITE_FIREBASE_PROJECT_ID",
      import.meta.env.VITE_FIREBASE_PROJECT_ID,
      !isTestOrEmulator,
    ) || "demo-test",
  storageBucket:
    getEnv(
      "VITE_FIREBASE_STORAGE_BUCKET",
      import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
      !isTestOrEmulator,
    ) || "demo-test.firebasestorage.app",
  messagingSenderId:
    getEnv(
      "VITE_FIREBASE_MESSAGING_SENDER_ID",
      import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      !isTestOrEmulator,
    ) || "1234567890",
  appId:
    getEnv(
      "VITE_FIREBASE_APP_ID",
      import.meta.env.VITE_FIREBASE_APP_ID,
      !isTestOrEmulator,
    ) || "1:1234567890:web:1234567890",
};
if (import.meta.env.DEV) {
  console.log("BROWSER_DEBUG_EMULATORS:", {
    rawMeta: import.meta.env.VITE_USE_FIREBASE_EMULATORS,
    evaluated: useEmulators,
    mode: import.meta.env.MODE,
  });
}

// Fail loudly in dev if env vars are missing, instead of a cryptic
// "auth/invalid-api-key" three files deep into the app.
if (
  import.meta.env.DEV ||
  (typeof process !== "undefined" && process.env.NODE_ENV !== "production")
) {
  const missingKeys = Object.entries(firebaseConfig)
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missingKeys.length > 0) {
    console.error(
      `[firebase] Missing env vars: ${missingKeys.join(", ")}. Copy .env.example to .env.local and fill in your Firebase project's web config (Project settings → General → Your apps).`,
    );
  }
}

export const firebaseApp: FirebaseApp = initializeApp(firebaseConfig);

// ---------------------------------------------------------------------------
// Firebase App Check
//
// Strategy (three-tier):
//   1. Production: ReCaptchaV3 using VITE_APPCHECK_SITE_KEY.
//   2. Local dev (emulator) with APPCHECK_DEBUG_TOKEN set: registered
//      debug token (whitelist once in Firebase Console → App Check → Apps →
//      Manage debug tokens).
//   3. Local dev without APPCHECK_DEBUG_TOKEN: the SDK auto-generates a
//      token and logs it as "[App Check] Debug token: <uuid>". Copy that UUID
//      to Firebase Console to whitelist it for your dev machine.
//
// DO NOT set VITE_APPCHECK_SITE_KEY=undefined to skip production enforcement —
// App Check is always active; it only switches provider based on environment.
//
// Deployment steps:
//   1. Firebase Console → App Check → Register your web app with reCAPTCHA v3.
//   2. Copy the site key to VITE_APPCHECK_SITE_KEY in your hosting environment.
//   3. Enforce App Check: Firebase Console → App Check → Firestore/Auth/Storage
//      → Enforce (after validating existing traffic shows in the dashboard).
// ---------------------------------------------------------------------------
const appCheckSiteKey = getEnv(
  "VITE_APPCHECK_SITE_KEY",
  import.meta.env.VITE_APPCHECK_SITE_KEY,
  false,
);
const appCheckDebugToken =
  typeof process !== "undefined"
    ? process.env.APPCHECK_DEBUG_TOKEN
    : undefined;

if (import.meta.env.PROD && typeof window !== "undefined" && appCheckDebugToken) {
  throw new Error(
    "SECURITY: APPCHECK_DEBUG_TOKEN must not be set in production client builds.",
  );
}

/**
 * Exported config error flag. When set, App.tsx renders a blocking error
 * screen instead of the normal application — React does mount, so the
 * error boundary can show a human-readable message rather than leaving
 * the user staring at a frozen loading spinner.
 *
 * App Check remains required for production security; we simply surface
 * the misconfiguration clearly rather than crashing at module scope.
 */
export let appCheckConfigError: string | null = null;
if (import.meta.env.PROD && !appCheckSiteKey && !useEmulators) {
  appCheckConfigError =
    "Production build requires VITE_APPCHECK_SITE_KEY. " +
    "Configure it in your hosting environment (Vercel / Firebase Hosting / etc).";
  console.error("[CRITICAL]", appCheckConfigError);
}
const isEmulatorMode = useEmulators;

export const appCheck = (() => {
  // Test environment (Vitest/jsdom) or Emulators (Playwright E2E): skip App Check entirely.
  // firebase/app is mocked in vitest.setup.ts; initializeAppCheck would crash
  // against the mocked undefined app. App Check security is verified in the
  // Firestore/Storage security rule tests, not in unit tests.
  if (import.meta.env.MODE === "test" || isEmulatorMode) {
    return null;
  }

  const isNode = typeof globalThis.window === "undefined";

  // Server-side / Node.js automation environments (GitHub Actions) are trusted backend runtimes.
  // App Check is strictly for browser client verification; server environments must not
  // require browser App Check tokens.
  if (isNode) {
    return null;
  }

  // Production path: real reCAPTCHA v3
  // Only attempt ReCaptcha if we are in a browser environment (window is defined).
  if (appCheckSiteKey && !isEmulatorMode) {
    return initializeAppCheck(firebaseApp, {
      provider: new ReCaptchaV3Provider(appCheckSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  }

  // Local / browser dev path: use the official App Check debug provider.
  // The SDK reads FIREBASE_APPCHECK_DEBUG_TOKEN if set, or auto-generates one
  // and logs it at startup. Whitelist the token in Firebase Console once.
  if (import.meta.env.DEV) {
    // Setting the global before initializeAppCheck activates the debug provider.
    (globalThis as any).FIREBASE_APPCHECK_DEBUG_TOKEN =
      appCheckDebugToken ??
      (globalThis as any).FIREBASE_APPCHECK_DEBUG_TOKEN ??
      true;

    return initializeAppCheck(firebaseApp, {
      // CustomProvider is a no-op here; the SDK intercepts via the global debug flag.
      provider: new CustomProvider({
        getToken: () =>
          Promise.resolve({
            token: "debug",
            expireTimeMillis: Date.now() + 3_600_000,
          }),
      }),
      isTokenAutoRefreshEnabled: true,
    });
  }

  // Fallback: no App Check in non-emulator, non-production environments
  console.warn(
    "[firebase] App Check not initialised — set VITE_APPCHECK_SITE_KEY for production " +
      "or VITE_USE_FIREBASE_EMULATORS=true for local development.",
  );
  return null;
})();

/**
 * Multi-tab IndexedDB persistence: Kitchen/Delivery/Accounts staff often
 * work with a spotty connection (delivery partners in transit, kitchens
 * with weak wifi) — cached reads keep the UI usable, and queued writes
 * sync once back online.
 */
export const auth: Auth = getAuth(firebaseApp);

// Force localStorage persistence for Firebase Auth instead of IndexedDB.
// iOS Safari and PWAs often wipe IndexedDB when the app is backgrounded or closed,
// causing users to be randomly logged out. LocalStorage is far more reliable for PWAs.
if (typeof globalThis.window !== "undefined") {
  setPersistence(auth, browserLocalPersistence).catch(console.error);
}

import { persistentSingleTabManager } from "firebase/firestore";

const isUsingMemoryCache =
  useEmulators ||
  import.meta.env.MODE === "test" ||
  typeof globalThis.window === "undefined";

const MEMORY_CACHE_FALLBACK_STORAGE_KEY = "mp_firestore_memory_fallback";

function readPersistedMemoryCacheFallback(): boolean {
  try {
    if (typeof localStorage !== "undefined") {
      return localStorage.getItem(MEMORY_CACHE_FALLBACK_STORAGE_KEY) === "1";
    }
  } catch {
    // Ignore storage read errors
  }
  return false;
}

function writePersistedMemoryCacheFallback(enabled: boolean): void {
  try {
    if (typeof localStorage !== "undefined") {
      if (enabled) {
        localStorage.setItem(MEMORY_CACHE_FALLBACK_STORAGE_KEY, "1");
      } else {
        localStorage.removeItem(MEMORY_CACHE_FALLBACK_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage write errors
  }
}

let forceMemoryCacheFallback = readPersistedMemoryCacheFallback();
let replacementAppSequence = 0;

function createFirestoreInstance(
  memoryOnly = false,
  targetApp: FirebaseApp = firebaseApp,
): Firestore {
  return initializeFirestore(
    targetApp,
    isUsingMemoryCache || forceMemoryCacheFallback || memoryOnly
      ? {
          // In emulator/E2E/Node/fallback mode:
          // 1. Use in-memory cache (no IndexedDB overhead or multi-tab locking).
          // 2. Force HTTP long-polling in test/emulator/headless environments so watch
          //    streams work reliably.
          localCache: memoryLocalCache(),
          ...(isUsingMemoryCache ? { experimentalForceLongPolling: true } : {}),
          ignoreUndefinedProperties: true,
        }
      : {
          // Use singleTabManager instead of multipleTabManager.
          // iOS Safari/PWAs have a severe bug where multipleTabManager freezes for 10-20s
          // trying to acquire locks when the app is foregrounded after a day.
          localCache: persistentLocalCache({
            tabManager: persistentSingleTabManager({ forceOwnership: false }),
          }),
          ignoreUndefinedProperties: true,
        },
  );
}

function createIsolatedReplacementFirestore(): Firestore {
  replacementAppSequence += 1;
  const replacementApp = initializeApp(
    firebaseConfig,
    `firestore-fallback-${replacementAppSequence}-${Date.now()}`,
  );
  return createFirestoreInstance(true, replacementApp);
}

export let db: Firestore = createFirestoreInstance();
let persistenceClearInFlight: Promise<boolean> | null = null;
const PERSISTENCE_CLEAR_TIMEOUT_MS = 3000;

export function isFirestorePersistenceClearing(): boolean {
  return persistenceClearInFlight !== null;
}

export async function waitForFirestoreReady(): Promise<void> {
  if (persistenceClearInFlight) {
    await persistenceClearInFlight;
  }
}

function withPersistenceTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<boolean> {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const timeoutPromise = new Promise<boolean>((resolve) => {
    timerId = setTimeout(() => {
      timedOut = true;
      console.warn(`[firebase] ${label} timed out after ${ms}ms.`);
      resolve(false);
    }, ms);
  });
  return Promise.race([
    promise
      .then(() => {
        if (timerId !== undefined) clearTimeout(timerId);
        return !timedOut;
      })
      .catch((err) => {
        if (timerId !== undefined) clearTimeout(timerId);
        console.warn(`[firebase] ${label} failed:`, err);
        return false;
      }),
    timeoutPromise,
  ]);
}

/**
 * Terminates the active persistent Firestore client and wipes its IndexedDB cache
 * on sign-out or user switch so stale offline data is never exposed to a later user.
 * Returns true ONLY if shutdown and clearIndexedDbPersistence() both completed cleanly;
 * on failure/timeout it switches subsequent instances to memory-only cache rather than
 * re-attaching the un-wiped persistent cache.
 */
export async function clearFirestorePersistence(): Promise<boolean> {
  if (isUsingMemoryCache || typeof indexedDB === "undefined") {
    return false;
  }
  if (persistenceClearInFlight) {
    return persistenceClearInFlight;
  }
  persistenceClearInFlight = (async () => {
    const targetDb = db;
    // Best-effort flush of accepted offline writes when online before wiping local cache.
    if (typeof navigator === "undefined" || navigator.onLine !== false) {
      await withPersistenceTimeout(
        waitForPendingWrites(targetDb),
        PERSISTENCE_CLEAR_TIMEOUT_MS,
        "waitForPendingWrites",
      );
    }

    const terminatePromise = Promise.resolve().then(() => terminate(targetDb));
    const terminatedOk = await withPersistenceTimeout(
      terminatePromise,
      PERSISTENCE_CLEAR_TIMEOUT_MS,
      "Firestore terminate",
    );

    if (!terminatedOk) {
      // Termination timed out: targetDb may still terminate asynchronously later.
      // Handle late termination separately without blocking the caller's deadline,
      // persist memory-only fallback across reloads, never re-init on the unterminated
      // default firebaseApp, and replace db via an isolated named app (plus safe reload).
      forceMemoryCacheFallback = true;
      writePersistedMemoryCacheFallback(true);
      void terminatePromise.catch((err) => {
        console.warn("[firebase] Late Firestore termination failed:", err);
      });
      try {
        db = createIsolatedReplacementFirestore();
      } catch {
        // Reload fallback below ensures clean memory-only boot
      }
      if (typeof window !== "undefined" && typeof window.location?.reload === "function") {
        window.location.reload();
      }
      return false;
    }

    const clearedOk = await withPersistenceTimeout(
      clearIndexedDbPersistence(targetDb),
      PERSISTENCE_CLEAR_TIMEOUT_MS,
      "clearIndexedDbPersistence",
    );

    const wipedDefaultAppStorage =
      clearedOk && (!targetDb.app || targetDb.app === firebaseApp);

    if (!clearedOk) {
      forceMemoryCacheFallback = true;
      writePersistedMemoryCacheFallback(true);
      try {
        db = createFirestoreInstance(true);
      } catch {
        db = createIsolatedReplacementFirestore();
      }
      return false;
    }

    if (wipedDefaultAppStorage) {
      forceMemoryCacheFallback = false;
      writePersistedMemoryCacheFallback(false);
    }

    try {
      db = createFirestoreInstance(!wipedDefaultAppStorage);
    } catch {
      db = createIsolatedReplacementFirestore();
    }
    return wipedDefaultAppStorage;
  })().finally(() => {
    persistenceClearInFlight = null;
  });
  return persistenceClearInFlight;
}

if (useEmulators) {
  setLogLevel("debug");
}

// Demote benign Firestore internal watch-stream BloomFilter retry logs to debug
// so they do not pollute browser developer consoles with spurious red errors
if (typeof globalThis.window !== "undefined") {
  const originalConsoleError = console.error;
  console.error = (...args: any[]) => {
    const firstArg = args[0];
    if (
      typeof firstArg === "string" &&
      firstArg.includes("@firebase/firestore") &&
      args.some(
        (arg) =>
          (typeof arg === "string" && arg.includes("BloomFilter")) ||
          arg?.name === "BloomFilterError",
      )
    ) {
      console.debug("[firestore-internal-fallback]", ...args);
      return;
    }
    originalConsoleError.apply(console, args);
  };
}

// On the Firebase Spark plan, Firebase Cloud Storage is disabled.
// Null stub exported to prevent runtime initialization crashes while preserving type contracts.
export const storage: FirebaseStorage = null as unknown as FirebaseStorage;
export const functions: Functions = getFunctions(firebaseApp, "asia-south1");

let messagingInstance: any = null;
let messagingChecked = false;

/**
 * FCM isn't available in every environment (unsupported browsers, iOS
 * Safari unless installed as a PWA, etc). Always resolve it through this
 * helper instead of calling getMessaging() directly — see
 * features/notifications (Phase: Notifications).
 */
export async function getMessagingIfSupported(): Promise<any | null> {
  if (
    import.meta.env.DEV ||
    import.meta.env.VITE_USE_FIREBASE_EMULATORS === "true"
  ) {
    return null;
  }
  if (messagingChecked) return messagingInstance;
  messagingChecked = true;

  try {
    const { getMessaging, isSupported } = await import("firebase/messaging");
    if (await isSupported()) {
      messagingInstance = getMessaging(firebaseApp);
    }
  } catch (err) {
    console.warn("[firebase] Failed to load messaging", err);
  }
  return messagingInstance;
}

// Analytics helper – returns Analytics instance only when user consented and supported
export async function initAnalytics(): Promise<any | null> {
  // Prevent unhandled rejections from Firebase SDK trying to fetch dynamic configs locally
  if (
    import.meta.env.DEV ||
    import.meta.env.VITE_USE_FIREBASE_EMULATORS === "true"
  ) {
    return null;
  }
  const { hasAnalyticsConsent } = await import("./analyticsConsent");
  if (!hasAnalyticsConsent()) {
    return null;
  }
  try {
    const { getAnalytics, isSupported } = await import("firebase/analytics");
    if (await isSupported()) {
      return getAnalytics(firebaseApp);
    }
  } catch (err) {
    console.warn("[firebase] Failed to load analytics", err);
  }
  return null;
}

// Performance Monitoring helper – silently skips if not supported
export async function initPerformance(): Promise<any | null> {
  if (
    import.meta.env.DEV ||
    import.meta.env.VITE_USE_FIREBASE_EMULATORS === "true"
  ) {
    return null;
  }
  try {
    const { getPerformance } = await import("firebase/performance");
    return getPerformance(firebaseApp);
  } catch {
    // Silently ignore if performance monitoring is not supported in the current environment
    return null;
  }
}

// Remote Config helper
export async function initRemoteConfig(): Promise<any | null> {
  if (
    import.meta.env.DEV ||
    import.meta.env.VITE_USE_FIREBASE_EMULATORS === "true"
  ) {
    return null;
  }
  try {
    const { getRemoteConfig } = await import("firebase/remote-config");
    const rc = getRemoteConfig(firebaseApp);
    rc.settings.minimumFetchIntervalMillis = 3600000;
    return rc;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Local Firebase Emulator Suite — strictly opt-in via env var, so `npm run
// dev` never silently talks to the emulator (or vice versa) depending on
// what happens to be running in a teammate's terminal. See README.md.
// ---------------------------------------------------------------------------
if (!import.meta.env.PROD && useEmulators) {
  // Use 127.0.0.1 instead of localhost to avoid IPv6 resolution issues in CI/Playwright
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8085);
  if (storage) {
    connectStorageEmulator(storage, "127.0.0.1", 9199);
  }
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);
  console.info("[firebase] Connected to local Emulator Suite.");
}
