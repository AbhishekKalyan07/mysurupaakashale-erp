import { useEffect, useState, useRef, type ReactNode } from "react";
import { onAuthStateChanged, type User as FirebaseUser } from "firebase/auth";
import { auth, clearFirestorePersistence } from "@/shared/lib/firebase";
import { queryClient } from "@/shared/lib/queryClient";
import { userRepository } from "@/shared/services/firestore/userRepository";
import { isRole, type Role } from "@/shared/constants/roles";
import type { UserProfile } from "@/shared/types";
import {
  signOutUser,
  handleGoogleRedirectResult,
  isAuthTransactionPending,
  subscribeAuthTransaction,
} from "../services/authService";
import * as authServiceModule from "../services/authService";
import type { AuthTransactionKind } from "../services/authService";
import type { AuthContextValue, AuthStatus } from "../types/auth.types";
import { AuthContext } from "./authContextInstance";

interface AuthProviderProps {
  children: ReactNode;
}

/**
 * Contract consumers can rely on:
 *  - status 'loading': we don't yet know if anyone is signed in. Never
 *    render app content or redirect to /login during this state.
 *  - status 'unauthenticated': definitely no one signed in.
 *  - status 'authenticated': we know the uid AND the authoritative role (from
 *    cache or Firestore). `profile` may still be updating in the background.
 */
function getInitialState(): {
  status: AuthStatus;
  role: Role | null;
  uid: string | null;
} {
  try {
    const lastUid =
      typeof localStorage !== "undefined"
        ? localStorage.getItem("last_active_uid")
        : null;
    if (lastUid) {
      const cached = localStorage.getItem(`auth_cache_${lastUid}`);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && parsed.uid === lastUid && isRole(parsed.role)) {
          return { status: "loading", role: parsed.role, uid: lastUid };
        }
      }
    }
  } catch {}
  return { status: "loading", role: null, uid: null };
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [init] = useState(getInitialState);
  const [status, setStatus] = useState<AuthStatus>(init.status);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [role, setRole] = useState<Role | null>(init.role);
  const roleRef = useRef<Role | null>(init.role);
  roleRef.current = role;
  const [error, setError] = useState<string | null>(() => {
    try {
      if (typeof sessionStorage !== "undefined") {
        const preserved = sessionStorage.getItem("auth_preserved_error");
        if (preserved) {
          sessionStorage.removeItem("auth_preserved_error");
          return preserved;
        }
      }
    } catch {}
    return null;
  });
  const preservedErrorRef = useRef<string | null>(null);
  const hasRestoredErrorRef = useRef<boolean>(error !== null);
  const backfillingDisplayIdRef = useRef<Set<string>>(new Set());
  const prevUidRef = useRef<string | null>(init.uid);
  const latestAuthUserRef = useRef<FirebaseUser | null>(null);
  const deferredAuthEventRef = useRef<{
    deferred: boolean;
    user: FirebaseUser | null;
    waitingForTxIds: Set<number> | null;
  }>({ deferred: false, user: null, waitingForTxIds: null });
  const authTransitionGenRef = useRef<number>(0);
  const activePersistenceClearRef = useRef<Promise<boolean> | null>(null);
  const isAwaitingProfileRef = useRef<boolean>(false);

  // 0. Handle Google Sign-In Redirects (PWA/Mobile)
  useEffect(() => {
    // If the user just completed a Google sign in via redirect (e.g. in the PWA),
    // this will capture the result and ensure their Firestore profile is created.
    handleGoogleRedirectResult().catch((err: any) => {
      console.error("[auth] Redirect error:", err);
      setError(
        err?.message ||
          "Authentication failed. Please check your browser settings or try again.",
      );
    });
  }, []);

  // 1. Resolve who's signed in via Firebase Auth
  useEffect(() => {
    const clearSessionCaches = () => {
      try {
        localStorage.removeItem("last_active_uid");
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (
            key &&
            (key.startsWith("auth_cache_") ||
              key.startsWith("auth_") ||
              key.startsWith("pwa_") ||
              key === "current_fcm_token")
          ) {
            keysToRemove.push(key);
          }
        }
        keysToRemove.forEach((k) => localStorage.removeItem(k));
        if (typeof sessionStorage !== "undefined") {
          sessionStorage.clear();
          if (preservedErrorRef.current) {
            sessionStorage.setItem("auth_preserved_error", preservedErrorRef.current);
          }
        }
      } catch {}
      try {
        queryClient.clear();
      } catch {}
    };

    const runPersistenceCleanup = (): Promise<boolean> => {
      if (typeof clearFirestorePersistence !== "function") {
        return Promise.resolve(false);
      }
      const clearPromise = Promise.resolve(clearFirestorePersistence()).finally(
        () => {
          if (activePersistenceClearRef.current === clearPromise) {
            activePersistenceClearRef.current = null;
          }
        },
      );
      activePersistenceClearRef.current = clearPromise;
      return clearPromise;
    };

    const awaitPendingFirestoreReady = async (): Promise<void> => {
      if (activePersistenceClearRef.current) {
        await activePersistenceClearRef.current;
      }
      try {
        const firebaseMod = await import("@/shared/lib/firebase");
        if (typeof firebaseMod.waitForFirestoreReady === "function") {
          await firebaseMod.waitForFirestoreReady();
        }
      } catch {
        // Ignore when mocked without waitForFirestoreReady
      }
    };

    const processAuthUser = (user: FirebaseUser | null) => {
      const transitionGen = ++authTransitionGenRef.current;
      const previousUid = prevUidRef.current;

      if (!user) {
        const hadActiveUser = previousUid !== null;
        prevUidRef.current = null;
        clearSessionCaches();
        const preservedMsg = preservedErrorRef.current;
        preservedErrorRef.current = null;
        if (preservedMsg) {
          setError(preservedMsg);
        }
        setFirebaseUser(null);
        setRole(null);
        roleRef.current = null;
        setProfile(null);
        setStatus("unauthenticated");

        if (hadActiveUser && typeof clearFirestorePersistence === "function") {
          void runPersistenceCleanup().then((wasTerminated) => {
            if (
              authTransitionGenRef.current !== transitionGen ||
              latestAuthUserRef.current !== null
            ) {
              return;
            }
            if (wasTerminated && typeof window !== "undefined") {
              const pathname = window.location.pathname;
              // Always reload when Firestore was terminated so BaseRepository singletons
              // bind to the fresh instance; preserved errors survive via sessionStorage.
              if (!pathname.startsWith("/login") && !pathname.startsWith("/signup")) {
                window.location.assign("/login");
              } else {
                window.location.reload();
              }
            } else if (!wasTerminated && preservedMsg) {
              try {
                if (typeof sessionStorage !== "undefined") {
                  sessionStorage.removeItem("auth_preserved_error");
                }
              } catch {}
            }
          });
        }
        return;
      }

      const finishSignInTransition = () => {
        if (
          authTransitionGenRef.current !== transitionGen ||
          latestAuthUserRef.current?.uid !== user.uid
        ) {
          return;
        }
        prevUidRef.current = user.uid;
        setFirebaseUser(user);
        try {
          localStorage.setItem("last_active_uid", user.uid);
        } catch {}

        // SWR Cache Hydration: check if we have a cached authoritative role for this user
        let cachedRole: Role | null = null;
        try {
          const cached = localStorage.getItem(`auth_cache_${user.uid}`);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (parsed && parsed.uid === user.uid && isRole(parsed.role)) {
              cachedRole = parsed.role;
            }
          }
        } catch {}

        if (cachedRole) {
          setRole(cachedRole);
          setStatus("authenticated");
        } else {
          // Wait for authoritative profile from Firestore before switching to authenticated
          setStatus("loading");
        }
      };

      const isUidSwitch = Boolean(previousUid && previousUid !== user.uid);
      const hasPendingCleanup = activePersistenceClearRef.current !== null;

      if (isUidSwitch || hasPendingCleanup) {
        if (isUidSwitch) {
          setFirebaseUser(null);
          setProfile(null);
          setRole(null);
          roleRef.current = null;
          clearSessionCaches();
          prevUidRef.current = null;
        }
        setStatus("loading");

        const cleanupStep = isUidSwitch
          ? runPersistenceCleanup()
          : awaitPendingFirestoreReady().then(() => false);

        void cleanupStep.then(async (wasTerminated) => {
          await awaitPendingFirestoreReady();
          if (
            authTransitionGenRef.current !== transitionGen ||
            latestAuthUserRef.current?.uid !== user.uid
          ) {
            return;
          }
          if (isUidSwitch && wasTerminated && typeof window !== "undefined") {
            window.location.reload();
          }
          finishSignInTransition();
        });
        return;
      }

      finishSignInTransition();
    };

    const getExpectedTxKind = (
      user: FirebaseUser,
    ): AuthTransactionKind | undefined => {
      const providers = Array.isArray(user.providerData)
        ? user.providerData.map((p) => p?.providerId).filter(Boolean)
        : [];
      const hasGoogle = providers.includes("google.com");
      const hasPassword = providers.includes("password");
      if (hasPassword && !hasGoogle) return "email";
      if (hasGoogle && !hasPassword) return "google";
      return undefined;
    };

    const unsubscribeAuth = onAuthStateChanged(
      auth,
      (user) => {
        latestAuthUserRef.current = user;
        if (user) {
          hasRestoredErrorRef.current = false;
          preservedErrorRef.current = null;
          try {
            if (typeof sessionStorage !== "undefined") {
              sessionStorage.removeItem("auth_preserved_error");
            }
          } catch {}
          setError(null);
        } else if (!preservedErrorRef.current && !hasRestoredErrorRef.current) {
          setError(null);
        }

        // Defer profile resolution while signUpCustomer / Google sign-in is still
        // completing Firestore profile & phone-uniqueness verification.
        if (user) {
          const getTxIdsFn = Object.keys(authServiceModule).includes(
            "getPendingAuthTransactionIds",
          )
            ? ((authServiceModule as any).getPendingAuthTransactionIds as
                | ((kind?: AuthTransactionKind) => number[])
                | undefined)
            : undefined;
          if (typeof getTxIdsFn === "function") {
            const matchingIds = getTxIdsFn(getExpectedTxKind(user));
            if (matchingIds.length > 0) {
              deferredAuthEventRef.current = {
                deferred: true,
                user,
                waitingForTxIds: new Set(matchingIds),
              };
              return;
            }
          } else if (
            typeof isAuthTransactionPending === "function" &&
            isAuthTransactionPending()
          ) {
            deferredAuthEventRef.current = {
              deferred: true,
              user,
              waitingForTxIds: null,
            };
            return;
          }
        }

        deferredAuthEventRef.current = {
          deferred: false,
          user: null,
          waitingForTxIds: null,
        };
        processAuthUser(user);
      },
      (err) => {
        console.error("[auth] onAuthStateChanged error:", err);
        setError("Something went wrong with authentication.");
        setStatus("unauthenticated");
      },
    );

    const unsubscribeTx =
      typeof subscribeAuthTransaction === "function"
        ? subscribeAuthTransaction(() => {
            if (!deferredAuthEventRef.current.deferred) return;
            const { user: deferredUser, waitingForTxIds } =
              deferredAuthEventRef.current;
            const getTxIdsFn = Object.keys(authServiceModule).includes(
              "getPendingAuthTransactionIds",
            )
              ? ((authServiceModule as any).getPendingAuthTransactionIds as
                  | ((kind?: AuthTransactionKind) => number[])
                  | undefined)
              : undefined;
            if (waitingForTxIds && typeof getTxIdsFn === "function") {
              const activeIds = new Set(getTxIdsFn());
              for (const id of waitingForTxIds) {
                if (activeIds.has(id)) {
                  return;
                }
              }
            } else if (
              typeof isAuthTransactionPending === "function" &&
              isAuthTransactionPending()
            ) {
              return;
            }
            deferredAuthEventRef.current = {
              deferred: false,
              user: null,
              waitingForTxIds: null,
            };
            processAuthUser(deferredUser);
          })
        : () => {};

    return () => {
      unsubscribeAuth();
      unsubscribeTx();
    };
  }, [init.status, init.uid]);

  // 2. Fetch their Firestore profile to determine their Role (Phase 3: No Custom Claims)
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) {
      setProfile(null);
      return;
    }

    // Safety timeout: if the Firestore subscription hasn't resolved after an
    // extended wait, show an error state and cleanly sign out if the profile never existed.
    // Skip while on /signup so multi-step Google redirect / account creation is never aborted mid-flow.
    const abortWithPreservedError = (message: string) => {
      preservedErrorRef.current = message;
      try {
        if (typeof sessionStorage !== "undefined") {
          sessionStorage.setItem("auth_preserved_error", message);
        }
      } catch {}
      setError(message);
      Promise.resolve(signOutUser()).catch(() =>
        setStatus("unauthenticated"),
      );
    };

    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const scheduleProfileTimeout = () => {
      if (timeoutId) clearTimeout(timeoutId);
      const isSignupRoute =
        typeof window !== "undefined" &&
        window.location.pathname.startsWith("/signup");
      if (isSignupRoute) {
        timeoutId = null;
        return;
      }
      timeoutId = setTimeout(() => {
        if (
          typeof window !== "undefined" &&
          window.location.pathname.startsWith("/signup")
        ) {
          return;
        }
        // If we are already authenticated from local cache and the browser is offline,
        // preserve offline access — do not drop the session.
        if (typeof navigator !== "undefined" && !navigator.onLine && roleRef.current) {
          console.warn("[auth] Offline: Preserving cached role session.");
          return;
        }

        console.error(
          "[auth] Profile load timed out after 20s — entering error state.",
        );
        abortWithPreservedError(
          "Could not load your profile. Please check your connection or try signing in again.",
        );
      }, 20000);
    };

    isAwaitingProfileRef.current = true;
    scheduleProfileTimeout();
    const handleRouteChange = () => {
      if (!isAwaitingProfileRef.current) return;
      scheduleProfileTimeout();
    };
    let originalPushState: typeof window.history.pushState | null = null;
    let originalReplaceState: typeof window.history.replaceState | null = null;
    if (typeof window !== "undefined") {
      window.addEventListener("popstate", handleRouteChange);
      originalPushState = window.history.pushState;
      originalReplaceState = window.history.replaceState;
      window.history.pushState = function (...args) {
        originalPushState!.apply(this, args);
        handleRouteChange();
      };
      window.history.replaceState = function (...args) {
        originalReplaceState!.apply(this, args);
        handleRouteChange();
      };
    }

    if (import.meta.env.DEV) {
      console.log("[auth] Subscribing to UID:", uid);
    }
    const unsubscribe = userRepository.subscribeToDoc(
      uid,
      (data) => {
        if (import.meta.env.DEV) {
          console.log("[auth] Received profile data:", data);
        }
        if (data && data.isActive === false) {
          isAwaitingProfileRef.current = false;
          if (timeoutId) clearTimeout(timeoutId);
          abortWithPreservedError(
            "Your account has been deactivated. Please contact support.",
          );
          return;
        }

        setProfile(data);

        if (data) {
          // Automatic backfill: if the user document lacks a displayId, allocate and persist it atomically
          if (
            !data.displayId &&
            data.role === "customer" &&
            !backfillingDisplayIdRef.current.has(uid) &&
            typeof userRepository.assignMissingCustomerDisplayId === "function"
          ) {
            backfillingDisplayIdRef.current.add(uid);
            userRepository
              .assignMissingCustomerDisplayId(uid)
              .catch((err) => {
                backfillingDisplayIdRef.current.delete(uid);
                console.error("[auth] Failed to backfill displayId for user:", err);
              });
          }

          if (!isRole(data.role)) {
            isAwaitingProfileRef.current = false;
            if (timeoutId) clearTimeout(timeoutId);
            abortWithPreservedError(
              `Invalid or missing role on profile: ${data.role}`,
            );
            return;
          }

          isAwaitingProfileRef.current = false;
          if (timeoutId) clearTimeout(timeoutId);
          // Persist the authoritative role to cache for the next cold boot
          try {
            localStorage.setItem(
              `auth_cache_${uid}`,
              JSON.stringify({ uid, role: data.role }),
            );
          } catch {
            // Ignore localStorage quota/blocking errors
          }

          setRole((prev) => (prev !== data.role ? data.role : prev));
          setStatus((prev) =>
            prev !== "authenticated" ? "authenticated" : prev,
          );
        } else {
          // If data is null (profile not yet created), we wait — the timeout above
          // will handle the case where it never arrives.
          if (import.meta.env.DEV) {
            console.warn(
              "[auth] Profile document is null. Waiting for creation...",
            );
          }
        }
      },
      (err) => {
        isAwaitingProfileRef.current = false;
        if (timeoutId) clearTimeout(timeoutId);
        console.error("[auth] Failed to subscribe to user profile:", err);
        setStatus("unauthenticated");
        abortWithPreservedError("Could not load your profile.");
      },
    );
    return () => {
      isAwaitingProfileRef.current = false;
      if (timeoutId) clearTimeout(timeoutId);
      if (typeof window !== "undefined") {
        window.removeEventListener("popstate", handleRouteChange);
        if (originalPushState) {
          window.history.pushState = originalPushState;
        }
        if (originalReplaceState) {
          window.history.replaceState = originalReplaceState;
        }
      }
      unsubscribe();
    };
  }, [firebaseUser?.uid]);
  // 3. Signal that critical startup (Auth + Profile resolution) is complete
  useEffect(() => {
    if (status !== "loading") {
      // Give React and any lazy-loaded routes enough time to mount and
      // fetch their initial data before firing the telemetry initialization event.
      // 5 seconds guarantees the dashboard is fully populated.
      const timer = setTimeout(() => {
        window.dispatchEvent(new Event("app-ready"));
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [status]);

  const value: AuthContextValue = {
    status,
    firebaseUser,
    profile,
    role,
    error,
    signOut: signOutUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
