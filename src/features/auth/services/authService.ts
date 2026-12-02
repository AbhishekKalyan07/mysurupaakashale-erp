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
import type { UserProfile } from "@/shared/types";
import { doc, updateDoc, arrayRemove } from "firebase/firestore";
import { db, auth } from "@/shared/lib/firebase";

let pendingAuthTransactions = 0;
const authTransactionListeners = new Set<() => void>();

export function isAuthTransactionPending(): boolean {
  return pendingAuthTransactions > 0;
}

export function subscribeAuthTransaction(listener: () => void): () => void {
  authTransactionListeners.add(listener);
  return () => {
    authTransactionListeners.delete(listener);
  };
}

async function runAuthTransaction<T>(fn: () => Promise<T>): Promise<T> {
  pendingAuthTransactions += 1;
  try {
    return await fn();
  } finally {
    pendingAuthTransactions = Math.max(0, pendingAuthTransactions - 1);
    if (pendingAuthTransactions === 0) {
      authTransactionListeners.forEach((listener) => {
        try {
          listener();
        } catch {}
      });
    }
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
    return "No account found with this email address.";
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
export async function signInWithGoogle(): Promise<UserCredential | void> {
  return runAuthTransaction(async () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters?.({ prompt: "select_account" });

    // Standalone installed PWAs on iOS can drop popup references, so redirect is safer there.
    // On regular mobile and desktop browsers, signInWithPopup avoids the third-party cookie
    // and storage partitioning restrictions that cause signInWithRedirect to drop credentials
    // when using a custom hosting domain (e.g. app.mysurupaakashale.in).
    const isPWA =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(display-mode: standalone)").matches;

    if (isPWA) {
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
    const displayId = await userRepository.generateNextDisplayId(
      "customer",
      user.displayName || "Google User",
    );

    await userRepository.create(
      {
        displayId,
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
      } as Omit<UserProfile, "id">,
      user.uid,
    );
  } else {
    const updates: Record<string, any> = {};
    if (!profile.displayId) {
      updates.displayId = await userRepository.generateNextDisplayId(
        profile.role || "customer",
        profile.fullName || user.displayName || "Google User",
      );
    }
    if (!profile.googleConnected) {
      updates.googleConnected = true;
    }
    if (Object.keys(updates).length > 0) {
      updates.updatedAt = serverTimestamp() as unknown as Timestamp;
      await userRepository.update(user.uid, updates as any);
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
  return runAuthTransaction(async () => {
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
  return runAuthTransaction(async () => {
    const credential = await createUserWithEmailAndPassword(
      auth,
      email,
      password,
    );

    try {
      const { doc } = await import("firebase/firestore");
      const { db } = await import("@/shared/lib/firebase");

      const phoneDocRef = doc(db, "userPhones", phone);

      // Set display name so backend ID generation can use it securely
      await updateProfile(credential.user, { displayName: fullName });

      const displayId = await userRepository.generateNextDisplayId(
        "customer",
        fullName,
      );

      const userDocRef = doc(db, "users", credential.user.uid);

      const { writeBatch } = await import("firebase/firestore");
      const batch = writeBatch(db);
      batch.set(phoneDocRef, { uid: credential.user.uid });
      batch.set(userDocRef, {
        displayId,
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
        id: credential.user.uid,
      });

      try {
        await batch.commit();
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
  await sendPasswordResetEmail(auth, email);
}

export async function authenticateWithGoogleForSignup() {
  return runAuthTransaction(async () => {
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
  return runAuthTransaction(async () => {
    try {
      const { doc } = await import("firebase/firestore");
      const { EmailAuthProvider, linkWithCredential } =
        await import("firebase/auth");
      const { db } = await import("@/shared/lib/firebase");

      const phoneDocRef = doc(db, "userPhones", phone);

      if (!user.email) {
        throw new Error("Google account is missing an email address.");
      }
      const emailCred = EmailAuthProvider.credential(user.email, password);
      await linkWithCredential(user, emailCred);

      const displayId = await userRepository.generateNextDisplayId(
        "customer",
        user.displayName || "Google User",
      );

      const userDocRef = doc(db, "users", user.uid);

      const { writeBatch } = await import("firebase/firestore");
      const batch = writeBatch(db);
      batch.set(phoneDocRef, { uid: user.uid });
      batch.set(userDocRef, {
        displayId,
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
        id: user.uid,
      });

      try {
        await batch.commit();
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
