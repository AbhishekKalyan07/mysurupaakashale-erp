import { Timestamp } from "firebase/firestore";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  GoogleAuthProvider,
  signOut as firebaseSignOut,
  updateProfile,
  sendPasswordResetEmail,
  type UserCredential,
} from "firebase/auth";
import { serverTimestamp } from "firebase/firestore";
import { queryClient } from "@/shared/lib/queryClient";
import { userRepository } from "@/shared/services/firestore/userRepository";
import { doc, updateDoc, arrayRemove } from "firebase/firestore";
import { db, auth } from "@/shared/lib/firebase";

export type AuthTransactionKind = "email" | "google";

let nextAuthTransactionId = 1;
const activeAuthTransactions = new Map<number, AuthTransactionKind>();
const authTransactionListeners = new Set<(settledId?: number) => void>();

export function isAuthTransactionPending(kind?: AuthTransactionKind): boolean {
  if (!kind) {
    return activeAuthTransactions.size > 0;
  }
  for (const txKind of activeAuthTransactions.values()) {
    if (txKind === kind) return true;
  }
  return false;
}

export function getPendingAuthTransactionIds(
  kind?: AuthTransactionKind,
): number[] {
  const ids: number[] = [];
  for (const [id, txKind] of activeAuthTransactions.entries()) {
    if (!kind || txKind === kind) {
      ids.push(id);
    }
  }
  return ids;
}

export function subscribeAuthTransaction(
  listener: (settledId?: number) => void,
): () => void {
  authTransactionListeners.add(listener);
  return () => {
    authTransactionListeners.delete(listener);
  };
}

async function runAuthTransaction<T>(
  kind: AuthTransactionKind,
  fn: () => Promise<T>,
): Promise<T> {
  const txId = nextAuthTransactionId++;
  activeAuthTransactions.set(txId, kind);
  try {
    try {
      const firebaseMod = await import("@/shared/lib/firebase");
      if (typeof firebaseMod.waitForFirestoreReady === "function") {
        await firebaseMod.waitForFirestoreReady();
      }
    } catch {
      // Proceed if firebase module mock does not expose waitForFirestoreReady
    }
    return await fn();
  } finally {
    activeAuthTransactions.delete(txId);
    authTransactionListeners.forEach((listener) => {
      try {
        listener(txId);
      } catch {}
    });
  }
}

const ERROR_MESSAGES: Record<string, string> = {
  "auth/invalid-email": "That email address doesn't look right.",
  "auth/user-disabled":
    "This account has been disabled. Contact support if that seems wrong.",
  "auth/user-not-found": "Incorrect email or password.",
  "auth/wrong-password": "Incorrect email or password.",
  "auth/invalid-credential": "Incorrect email or password.",
  "auth/email-already-in-use":
    "An account with this email already exists — try signing in instead.",
  "auth/weak-password": "Password should be at least 6 characters.",
  "auth/too-many-requests":
    "Too many attempts. Please wait a moment and try again.",
  "auth/network-request-failed":
    "Network error — check your connection and try again.",
  "auth/popup-blocked":
    "Popup was blocked by your browser. Please allow popups for this site and try again.",
  "auth/account-exists-with-different-credential":
    "An account already exists with the same email address but different sign-in credentials. Sign in using the original provider.",
};

/** Turns a raw Firebase Auth error into copy that's safe and useful to show a user. */
export function mapAuthError(
  error: unknown,
  context?: "login" | "resetPassword",
): string {
  const code = (error as { code?: string } | undefined)?.code;
  const msg = (error as { message?: string } | undefined)?.message;

  if (
    code === "auth/popup-closed-by-user" ||
    code === "auth/cancelled-popup-request"
  ) {
    return "Sign-in cancelled.";
  }

  if (context === "resetPassword" && code === "auth/user-not-found") {
    return "If an account exists with this email, a password reset link has been sent.";
  }

  return (
    (code && ERROR_MESSAGES[code]) ||
    msg ||
    "Something went wrong. Please try again."
  );
}

export async function signIn(
  email: string,
  password: string,
): Promise<UserCredential> {
  return signInWithEmailAndPassword(auth, email, password);
}
function isIOSOrIPadOS(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iphone|ipad|ipod/i.test(ua)) return true;
  // iPadOS 13+ desktop mode reports Macintosh with multi-touch points.
  if (/macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1) return true;
  return false;
}

function shouldUseGoogleRedirect(): boolean {
  if (typeof window === "undefined") return false;
  const isStandaloneMatchMedia =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  const isIOSStandalone = Boolean(
    (window.navigator as { standalone?: boolean } | undefined)?.standalone,
  );
  return isStandaloneMatchMedia || isIOSStandalone || isIOSOrIPadOS();
}

export async function signInWithGoogle(): Promise<UserCredential | void> {
  return runAuthTransaction("google", async () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters?.({ prompt: "select_account" });

    // Standalone PWAs (including iOS navigator.standalone) and iOS/iPadOS WebKit browsers
    // drop popup window references or block async post-await window.open(), causing
    // signInWithPopup to stall or fail. Same-origin authDomain in firebase.ts enables
    // first-party redirect cookies so signInWithRedirect + getRedirectResult() succeeds.
    if (shouldUseGoogleRedirect()) {
      await signInWithRedirect(auth, provider);
      return;
    }

    try {
      const credential = await signInWithPopup(auth, provider);
      await finishGoogleLogin(credential.user);
      return credential;
    } catch (error: any) {
      // If popup was blocked by browser policy or unsupported in the current context,
      // gracefully fall back to redirect.
      if (
        error?.code === "auth/popup-blocked" ||
        error?.code === "auth/operation-not-supported-in-this-environment"
      ) {
        console.warn(
          "[auth] signInWithPopup blocked or unsupported, falling back to redirect:",
          error,
        );
        await signInWithRedirect(auth, provider);
        return;
      }
      throw error;
    }
  });
}

/** Processes a completed Google Sign In (from either popup or redirect). */
async function finishGoogleLogin(user: import("firebase/auth").User) {
  const profile = await userRepository.getById(user.uid);

  if (!profile) {
    await userRepository.createCustomerProfileWithDisplayId({
      uid: user.uid,
      profileData: {
        role: "customer",
        fullName: user.displayName || "Google User",
        email: user.email || "",
        phone: "", // Collect during onboarding
        photoUrl: user.photoURL || null,
        isActive: true,
        addresses: [],
        addressIds: [],
        defaultAddressId: null,
        createdAt: serverTimestamp() as unknown as Timestamp,
        updatedAt: serverTimestamp() as unknown as Timestamp,
        emailVerified: user.emailVerified,
        googleConnected: true,
        passwordCreated: false,
      },
    });
  } else {
    const extraUpdates: Record<string, any> = {};
    if (!profile.googleConnected) {
      extraUpdates.googleConnected = true;
    }
    if (!profile.displayId && (!profile.role || profile.role === "customer")) {
      await userRepository.assignMissingCustomerDisplayId(user.uid, extraUpdates);
    } else if (!profile.displayId) {
      const displayId = await userRepository.generateNextDisplayId(
        profile.role,
        profile.fullName || user.displayName || "Google User",
      );
      await userRepository.update(user.uid, {
        ...extraUpdates,
        displayId,
        updatedAt: serverTimestamp() as unknown as Timestamp,
      } as any);
    } else if (Object.keys(extraUpdates).length > 0) {
      extraUpdates.updatedAt = serverTimestamp() as unknown as Timestamp;
      await userRepository.update(user.uid, extraUpdates as any);
    }
  }
}

/**
 * Call this exactly once on app boot to handle the case where a user
 * was redirected back to the app from Google Sign-In (e.g. standalone PWA or
 * popup-blocked redirect fallback).
 * Returns the resolved UserCredential if a redirect was completed, or null otherwise.
 */
export async function handleGoogleRedirectResult(): Promise<UserCredential | null> {
  return runAuthTransaction("google", async () => {
    const credential = await getRedirectResult(auth);
    if (credential?.user) {
      await finishGoogleLogin(credential.user);
    }
    return credential;
  });
}

/**
 * Customer self-signup. The Firestore `users/{uid}` profile (role:
 * 'customer') is already created server-side by the time this resolves —
 * see functions/src/auth/onUserCreate.ts, a blocking function that runs
 * before account creation completes. That function has no access to a
 * display name or phone number (email/password signup doesn't carry
 * either), so this patches both onto the already-created profile as a
 * normal, rules-checked client write (a user updating their own document).
 */
export async function signUpCustomer(
  email: string,
  password: string,
  fullName: string,
  phone: string,
): Promise<UserCredential> {
  return runAuthTransaction("email", async () => {
    const credential = await createUserWithEmailAndPassword(
      auth,
      email,
      password,
    );

    try {
      // Set display name so backend ID generation can use it securely
      await updateProfile(credential.user, { displayName: fullName });

      try {
        await userRepository.createCustomerProfileWithDisplayId({
          uid: credential.user.uid,
          phoneRegistry: { phone, uid: credential.user.uid },
          profileData: {
            role: "customer",
            fullName,
            email,
            phone,
            photoUrl: null,
            isActive: true,
            addresses: [],
            addressIds: [],
            defaultAddressId: null,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            emailVerified: credential.user.emailVerified,
            googleConnected: false,
            passwordCreated: true,
          },
        });
      } catch (e: any) {
        if (e.code === "permission-denied") {
          throw new Error(
            "An account with this mobile number already exists — try signing in instead.",
          );
        }
        throw e;
      }
    } catch (error) {
      console.error("Failed to initialize customer profile:", error);
      try {
        await credential.user.delete();
      } catch (cleanupError) {
        console.error(
          "Failed to clean up auth user after failed initialization:",
          cleanupError,
        );
        console.error(
          `ORPHANED_AUTH_ACCOUNT: UID ${credential.user.uid} was created but profile initialization failed and account deletion failed. Manual server-side reconciliation required.`,
        );
        await firebaseSignOut(auth);
      }
      throw error;
    }

    return credential;
  });
}

export async function signOutUser(): Promise<void> {
  try {
    const currentUser = auth.currentUser;
    const currentToken = localStorage.getItem("current_fcm_token");

    if (currentUser && currentToken) {
      try {
        const userRef = doc(db, "users", currentUser.uid);
        await updateDoc(userRef, {
          fcmTokens: arrayRemove(currentToken),
        });
      } catch (err) {
        console.warn("Failed to remove FCM token on signout:", err);
      }
    }

    localStorage.removeItem("last_active_uid");
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        (key.startsWith("auth_") ||
          key.startsWith("pwa_") ||
          key === "current_fcm_token")
      ) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.clear();
    }
  } catch {}

  try {
    await queryClient.cancelQueries();
  } catch {}
  queryClient.clear();
  await firebaseSignOut(auth);

  try {
    const firebaseMod = await import("@/shared/lib/firebase");
    if (typeof firebaseMod.clearFirestorePersistence === "function") {
      await firebaseMod.clearFirestorePersistence();
    }
  } catch (err) {
    console.warn("[auth] Failed to clear Firestore persistence on signout:", err);
  }
}

export async function resetPassword(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (error) {
    if (
      (error as { code?: string } | undefined)?.code === "auth/user-not-found"
    ) {
      return;
    }
    throw error;
  }
}

export async function authenticateWithGoogleForSignup() {
  return runAuthTransaction("google", async () => {
    const { GoogleAuthProvider, signInWithPopup } = await import("firebase/auth");
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters?.({ prompt: "select_account" });
    const credential = await signInWithPopup(auth, provider);
    const profile = await userRepository.getById(credential.user.uid);
    return { user: credential.user, exists: !!profile };
  });
}

export async function signUpWithGoogle(
  user: any,
  phone: string,
  password: string,
): Promise<void> {
  return runAuthTransaction("google", async () => {
    try {
      const { EmailAuthProvider, linkWithCredential } =
        await import("firebase/auth");

      if (!user.email) {
        throw new Error("Google account is missing an email address.");
      }
      const emailCred = EmailAuthProvider.credential(user.email, password);
      await linkWithCredential(user, emailCred);

      try {
        await userRepository.createCustomerProfileWithDisplayId({
          uid: user.uid,
          phoneRegistry: { phone, uid: user.uid },
          profileData: {
            role: "customer",
            fullName: user.displayName || "Google User",
            email: user.email,
            phone: phone,
            photoUrl: user.photoURL || null,
            isActive: true,
            addresses: [],
            addressIds: [],
            defaultAddressId: null,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            emailVerified: user.emailVerified,
            googleConnected: true,
            passwordCreated: true,
          },
        });
      } catch (e: any) {
        if (e.code === "permission-denied") {
          throw new Error("An account with this mobile number already exists.");
        }
        throw e;
      }
    } catch (error) {
      console.error("Failed to initialize Google customer profile:", error);
      const { signOut: firebaseSignOut } = await import("firebase/auth");
      try {
        await user.delete();
      } catch (cleanupError) {
        console.error(
          `ORPHANED_AUTH_ACCOUNT: UID ${user.uid} was created but profile initialization failed and account deletion failed. Manual server-side reconciliation required.`,
          cleanupError,
        );
        await firebaseSignOut(auth);
      }
      throw error;
    }
  });
}

export async function cancelGoogleSignup(user: any): Promise<void> {
  const { signOut: firebaseSignOut } = await import("firebase/auth");
  try {
    await user.delete();
  } catch {
    await firebaseSignOut(auth);
  }
}
