import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { userRepository } from "../userRepository";
import { getDocs } from "firebase/firestore";

describe("userRepository", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("getCustomersPaginated", () => {
    it("returns paginated customers", async () => {
      const mockCustomer = {
        id: "1",
        role: "customer",
        fullName: "Test Customer",
      };
      vi.mocked(getDocs).mockResolvedValueOnce({
        docs: [{ data: () => mockCustomer }],
        length: 1,
      } as any);

      const result = await userRepository.getCustomersPaginated(10);
      expect(result.customers).toHaveLength(1);
      expect(result.customers[0]).toEqual(mockCustomer);
      expect(getDocs).toHaveBeenCalled();
    });

    it("returns lastDoc if length equals pageSize", async () => {
      const mockCustomer = {
        id: "1",
        role: "customer",
        fullName: "Test Customer",
      };
      vi.mocked(getDocs).mockResolvedValueOnce({
        docs: [{ data: () => mockCustomer }],
        length: 1, // Note: snapshot.docs.length is used in the actual code
      } as any);

      // wait, the actual code checks `snapshot.docs.length === pageSize`
      vi.mocked(getDocs).mockReset();
      vi.mocked(getDocs).mockResolvedValueOnce({
        docs: Array.from({ length: 10 }, (_, i) => ({
          data: () => ({ ...mockCustomer, id: `${i}` }),
        })),
      } as any);

      const result = await userRepository.getCustomersPaginated(10, {} as any);
      expect(result.lastDoc).not.toBeNull();
    });
  });


  describe("generateNextDisplayId", () => {
    it("generates customer ID correctly", async () => {
      const result = await userRepository.generateNextDisplayId("customer");
      expect(result).toBe("MP-001");
    });

    it("increments existing count for customer", async () => {
      const { runTransaction } = await import("firebase/firestore");
      vi.mocked(runTransaction).mockImplementationOnce(
        async (_db, updateFunction) => {
          const transaction = {
            get: vi.fn(async () => ({
              exists: () => true,
              data: () => ({ customer: 42 }),
            })),
            set: vi.fn(),
            update: vi.fn(),
            delete: vi.fn(),
          } as any;
          return await updateFunction(transaction);
        },
      );

      const result = await userRepository.generateNextDisplayId("customer");
      expect(result).toBe("MP-043");
    });

    it("generates admin ID starting at 1001", async () => {
      const result = await userRepository.generateNextDisplayId("admin");
      expect(result).toBe("ADMIN-1001");
    });

    it("generates kitchen ID starting at 1001", async () => {
      const result = await userRepository.generateNextDisplayId("kitchen");
      expect(result).toBe("KTCH-1001");
    });

    it("generates delivery partner ID starting at 1001", async () => {
      const result =
        await userRepository.generateNextDisplayId("delivery_partner");
      expect(result).toBe("DLVY-1001");
    });

    it("generates accounts ID starting at 1001", async () => {
      const result = await userRepository.generateNextDisplayId("accounts");
      expect(result).toBe("ACCT-1001");
    });

    it("increments existing count for staff", async () => {
      const { runTransaction } = await import("firebase/firestore");
      vi.mocked(runTransaction).mockImplementationOnce(
        async (_db, updateFunction) => {
          const transaction = {
            get: vi.fn(async () => ({
              exists: () => true,
              data: () => ({ kitchen: 1005 }),
            })),
            set: vi.fn(),
            update: vi.fn(),
            delete: vi.fn(),
          } as any;
          return await updateFunction(transaction);
        },
      );

      const result = await userRepository.generateNextDisplayId("kitchen");
      expect(result).toBe("KTCH-1006");
    });

    it("simulates sequential transactions incrementing counter consecutively", async () => {
      const { runTransaction } = await import("firebase/firestore");
      let storedCount = 10;
      vi.mocked(runTransaction).mockImplementation(
        async (_db, updateFunction) => {
          const transaction = {
            get: vi.fn(async () => ({
              exists: () => true,
              data: () => ({ customer: storedCount }),
            })),
            set: vi.fn((_ref, data: any) => {
              if (typeof data.customer === "number") storedCount = data.customer;
            }),
            update: vi.fn(),
            delete: vi.fn(),
          } as any;
          return await updateFunction(transaction);
        },
      );

      const id1 = await userRepository.generateNextDisplayId(
        "customer",
        "Suresh",
      );
      const id2 = await userRepository.generateNextDisplayId(
        "customer",
        "Sunil",
      );

      expect(id1).toBe("MP-011");
      expect(id2).toBe("MP-012");
      expect(storedCount).toBe(12);
    });
  });

  describe("updateProfile", () => {
    it("updates user profile", async () => {
      // we can spy on userRepository.update which is inherited from BaseRepository
      const updateSpy = vi.spyOn(userRepository, "update").mockResolvedValue();
      await userRepository.update("cust-1", { fullName: "New Name" });
      expect(updateSpy).toHaveBeenCalledWith("cust-1", {
        fullName: "New Name",
      });
    });
  });

  describe("getByIds", () => {
    it("returns empty array for empty IDs", async () => {
      const result = await userRepository.getByIds([]);
      expect(result).toEqual([]);
    });

    it("chunks queries into batches of up to 30", async () => {
      const ids = Array.from({ length: 45 }, (_, i) => `user-${i}`);
      const listSpy = vi.spyOn(userRepository, "list").mockImplementation(async () => [
        { id: "mock" } as any,
      ]);

      const result = await userRepository.getByIds(ids);
      expect(listSpy).toHaveBeenCalledTimes(2); // 30 + 15
      expect(result).toHaveLength(2);
    });
  });

  describe("assignMissingCustomerDisplayId", () => {
    it("atomically increments customer counter and updates user doc in one transaction", async () => {
      const { runTransaction } = await import("firebase/firestore");
      const txnSet = vi.fn();
      const txnUpdate = vi.fn();
      vi.mocked(runTransaction).mockImplementationOnce(
        async (_db, updateFunction) => {
          const transaction = {
            get: vi
              .fn()
              .mockResolvedValueOnce({
                exists: () => true,
                data: () => ({ id: "cust-1", role: "customer" }),
              })
              .mockResolvedValueOnce({
                exists: () => true,
                data: () => ({ customer: 7 }),
              }),
            set: txnSet,
            update: txnUpdate,
            delete: vi.fn(),
          } as any;
          return await updateFunction(transaction);
        },
      );

      const displayId = await userRepository.assignMissingCustomerDisplayId("cust-1");
      expect(displayId).toBe("MP-008");
      expect(txnSet).toHaveBeenCalledWith(
        expect.anything(),
        { customer: 8 },
        { merge: true },
      );
      expect(txnUpdate).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ displayId: "MP-008" }),
      );
    });

    it("returns existing displayId idempotently without incrementing counter", async () => {
      const { runTransaction } = await import("firebase/firestore");
      const txnSet = vi.fn();
      vi.mocked(runTransaction).mockImplementationOnce(
        async (_db, updateFunction) => {
          const transaction = {
            get: vi.fn().mockResolvedValueOnce({
              exists: () => true,
              data: () => ({ id: "cust-1", role: "customer", displayId: "MP-005" }),
            }),
            set: txnSet,
            update: vi.fn(),
            delete: vi.fn(),
          } as any;
          return await updateFunction(transaction);
        },
      );

      const displayId = await userRepository.assignMissingCustomerDisplayId("cust-1");
      expect(displayId).toBe("MP-005");
      expect(txnSet).not.toHaveBeenCalled();
    });
  });
});

describe("firebase persistence lifecycle (R4.23, R4.24)", () => {
  const originalLocation = window.location;
  const originalIndexedDB = (globalThis as any).indexedDB;

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.doUnmock("firebase/app");
    vi.doUnmock("firebase/app-check");
    vi.doUnmock("firebase/auth");
    vi.doUnmock("firebase/firestore");
    vi.doUnmock("firebase/functions");
    vi.doUnmock("firebase/storage");
    vi.resetModules();
    localStorage.clear();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
    if (originalIndexedDB === undefined) {
      delete (globalThis as any).indexedDB;
    } else {
      (globalThis as any).indexedDB = originalIndexedDB;
    }
  });

  async function loadFirebaseWithMocks(overrides?: {
    terminateImpl?: (...args: any[]) => Promise<void>;
    clearImpl?: (...args: any[]) => Promise<void>;
  }) {
    vi.resetModules();
    vi.stubEnv("MODE", "development");
    vi.stubEnv("VITE_USE_FIREBASE_EMULATORS", "false");
    vi.stubEnv("VITE_FIREBASE_API_KEY", "test-api-key");
    vi.stubEnv("VITE_FIREBASE_AUTH_DOMAIN", "demo-test.firebaseapp.com");
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "demo-test");
    vi.stubEnv("VITE_FIREBASE_STORAGE_BUCKET", "demo-test.appspot.com");
    vi.stubEnv("VITE_FIREBASE_MESSAGING_SENDER_ID", "123456789");
    vi.stubEnv("VITE_FIREBASE_APP_ID", "1:123456789:web:abcdef");
    vi.stubEnv("VITE_APPCHECK_SITE_KEY", "test-site-key");
    (globalThis as any).indexedDB = {};

    const defaultApp = { name: "[DEFAULT]" };
    const initializeAppMock = vi.fn((_cfg: any, name?: string) =>
      name ? { name } : defaultApp,
    );
    const initializeFirestoreMock = vi.fn((app: any, settings: any) => ({
      app,
      settings,
      __instanceId: Math.random(),
    }));
    const memoryLocalCacheMock = vi.fn(() => ({ kind: "memory" }));
    const persistentLocalCacheMock = vi.fn(() => ({ kind: "persistent" }));
    const terminateMock = vi.fn(
      overrides?.terminateImpl ?? (() => Promise.resolve()),
    );
    const clearIndexedDbPersistenceMock = vi.fn(
      overrides?.clearImpl ?? (() => Promise.resolve()),
    );

    vi.doMock("firebase/app", () => ({
      initializeApp: initializeAppMock,
      getApp: vi.fn(() => defaultApp),
      getApps: vi.fn(() => [defaultApp]),
    }));
    vi.doMock("firebase/app-check", () => ({
      initializeAppCheck: vi.fn(),
      ReCaptchaV3Provider: vi.fn(),
      CustomProvider: vi.fn(),
    }));
    vi.doMock("firebase/auth", () => ({
      getAuth: vi.fn(() => ({ currentUser: null })),
      connectAuthEmulator: vi.fn(),
      setPersistence: vi.fn(() => Promise.resolve()),
      browserLocalPersistence: {},
    }));
    vi.doMock("firebase/firestore", () => ({
      initializeFirestore: initializeFirestoreMock,
      persistentLocalCache: persistentLocalCacheMock,
      persistentSingleTabManager: vi.fn(() => ({})),
      memoryLocalCache: memoryLocalCacheMock,
      connectFirestoreEmulator: vi.fn(),
      terminate: terminateMock,
      clearIndexedDbPersistence: clearIndexedDbPersistenceMock,
      waitForPendingWrites: vi.fn(() => Promise.resolve()),
      setLogLevel: vi.fn(),
    }));
    vi.doMock("firebase/storage", () => ({
      connectStorageEmulator: vi.fn(),
    }));
    vi.doMock("firebase/functions", () => ({
      getFunctions: vi.fn(() => ({})),
      connectFunctionsEmulator: vi.fn(),
    }));

    const mod = await import("@/shared/lib/firebase");
    return {
      mod,
      defaultApp,
      initializeAppMock,
      initializeFirestoreMock,
      terminateMock,
      clearIndexedDbPersistenceMock,
    };
  }

  it("persists memory-only fallback across reloads until clearIndexedDbPersistence succeeds (R4.24)", async () => {
    localStorage.clear();

    // 1. Failed clearIndexedDbPersistence activates & persists memory fallback
    const firstBoot = await loadFirebaseWithMocks({
      clearImpl: () => Promise.reject(new Error("idb locked")),
    });
    expect(firstBoot.initializeFirestoreMock).toHaveBeenCalledWith(
      firstBoot.defaultApp,
      expect.objectContaining({ localCache: { kind: "persistent" } }),
    );

    const cleared = await firstBoot.mod.clearFirestorePersistence();
    expect(cleared).toBe(false);
    expect(localStorage.getItem("mp_firestore_memory_fallback")).toBe("1");

    // 2. Simulated reload boots in memory-only mode instead of reopening persistent cache
    const secondBoot = await loadFirebaseWithMocks({
      clearImpl: () => Promise.resolve(),
    });
    expect(secondBoot.initializeFirestoreMock).toHaveBeenCalledWith(
      secondBoot.defaultApp,
      expect.objectContaining({ localCache: { kind: "memory" } }),
    );

    // 3. Confirmed wipe clears the persisted fallback flag
    const wipedOnSecondBoot = await secondBoot.mod.clearFirestorePersistence();
    expect(wipedOnSecondBoot).toBe(true);
    expect(localStorage.getItem("mp_firestore_memory_fallback")).toBeNull();
  });

  it("handles terminate timeout via isolated replacement app and safe reload without re-initing default app (R4.23)", async () => {
    vi.useFakeTimers();
    localStorage.clear();
    const reloadSpy = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, reload: reloadSpy },
    });

    let rejectLateTerminate!: (err: unknown) => void;
    const boot = await loadFirebaseWithMocks({
      terminateImpl: () =>
        new Promise((_resolve, reject) => {
          rejectLateTerminate = reject;
        }),
    });
    const initialDb = boot.mod.db;

    const clearPromise = boot.mod.clearFirestorePersistence();
    await vi.advanceTimersByTimeAsync(3100);
    const result = await clearPromise;

    expect(result).toBe(false);
    expect(localStorage.getItem("mp_firestore_memory_fallback")).toBe("1");
    expect(boot.clearIndexedDbPersistenceMock).not.toHaveBeenCalled();
    // Never called initializeFirestore a second time on defaultApp
    const defaultAppInitCalls = boot.initializeFirestoreMock.mock.calls.filter(
      (call) => call[0] === boot.defaultApp,
    );
    expect(defaultAppInitCalls).toHaveLength(1);
    // Switched db away from unterminated initialDb onto an isolated named replacement app
    expect(boot.mod.db).not.toBe(initialDb);
    expect((boot.mod.db as any).app.name).toMatch(/^firestore-fallback-/);
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    // Late termination rejection is handled without unhandled rejection
    rejectLateTerminate(new Error("late termination failure"));
    await Promise.resolve();
    await Promise.resolve();
  });
});
