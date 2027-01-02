import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Timestamp } from "firebase-admin/firestore";

const mocks = vi.hoisted(() => ({
  getApps: vi.fn(() => [] as any[]),
  ensureAdminFirestoreForAutomation: vi.fn(),
  readFileSync: vi.fn(),
}));

vi.mock("firebase-admin/app", async (importOriginal) => {
  const actual = await importOriginal<typeof import("firebase-admin/app")>();
  return {
    ...actual,
    getApps: mocks.getApps,
  };
});

vi.mock("../auth", () => ({
  ensureAdminFirestoreForAutomation: mocks.ensureAdminFirestoreForAutomation,
}));

vi.mock("fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fs")>();
  return {
    ...actual,
    readFileSync: mocks.readFileSync,
  };
});

import {
  hydrateFirestoreTimestamps,
  restoreBackupData,
  runRestore,
  verifyBackupManifest,
} from "../restore";
import {
  decryptBufferGcm,
  encryptBufferGcm,
  sha256Hex,
  type BackupManifest,
} from "../backupCrypto";

describe("restore.ts — hydrateFirestoreTimestamps (Nit 11)", () => {
  it("hydrates Firestore v12 Timestamp.toJSON() shape into Timestamp instances", () => {
    const input = {
      id: "ord-1",
      createdAt: {
        type: "firestore/timestamp/1.0",
        seconds: 1735689600,
        nanoseconds: 500000000,
      },
      nested: {
        updatedAt: {
          type: "firestore/timestamp/1.0",
          seconds: 1735689700,
          nanoseconds: 0,
        },
      },
      history: [
        {
          changedAt: {
            type: "firestore/timestamp/1.0",
            seconds: 1735689800,
            nanoseconds: 123,
          },
        },
      ],
    };

    const result = hydrateFirestoreTimestamps(input) as any;
    expect(result.createdAt).toBeInstanceOf(Timestamp);
    expect(result.createdAt.seconds).toBe(1735689600);
    expect(result.createdAt.nanoseconds).toBe(500000000);
    expect(result.nested.updatedAt).toBeInstanceOf(Timestamp);
    expect(result.history[0].changedAt).toBeInstanceOf(Timestamp);
  });

  it("hydrates plain { seconds, nanoseconds } and Admin { _seconds, _nanoseconds } shapes", () => {
    const input = {
      plainTs: { seconds: 1700000000, nanoseconds: 250 },
      adminTs: { _seconds: 1700000100, _nanoseconds: 750 },
    };

    const result = hydrateFirestoreTimestamps(input) as any;
    expect(result.plainTs).toBeInstanceOf(Timestamp);
    expect(result.plainTs.seconds).toBe(1700000000);
    expect(result.adminTs).toBeInstanceOf(Timestamp);
    expect(result.adminTs.seconds).toBe(1700000100);
  });

  it("leaves non-timestamp maps and out-of-range nanoseconds untouched", () => {
    const input = {
      extraKeyMap: { seconds: 10, nanoseconds: 0, note: "timer" },
      badNanos: { seconds: 10, nanoseconds: 1_000_000_000 },
      negativeNanos: { seconds: 10, nanoseconds: -1 },
      floatSeconds: { seconds: 10.5, nanoseconds: 0 },
      regularField: "ok",
    };

    const result = hydrateFirestoreTimestamps(input) as any;
    expect(result.extraKeyMap).not.toBeInstanceOf(Timestamp);
    expect(result.extraKeyMap).toEqual({ seconds: 10, nanoseconds: 0, note: "timer" });
    expect(result.badNanos).not.toBeInstanceOf(Timestamp);
    expect(result.negativeNanos).not.toBeInstanceOf(Timestamp);
    expect(result.floatSeconds).not.toBeInstanceOf(Timestamp);
    expect(result.regularField).toBe("ok");
  });
});

describe("restore.ts — project guard (R2.5) and wildcard subcollection restore (R5.17)", () => {
  const envBackup: Record<string, string | undefined> = {};
  const ENV_KEYS = [
    "VITE_FIREBASE_PROJECT_ID",
    "FIREBASE_PROJECT_ID",
    "FIRESTORE_EMULATOR_HOST",
    "FIREBASE_AUTH_EMULATOR_HOST",
    "VITE_USE_FIREBASE_EMULATORS",
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    for (const k of ENV_KEYS) {
      envBackup[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const k of ENV_KEYS) {
      if (envBackup[k] === undefined) delete process.env[k];
      else process.env[k] = envBackup[k];
    }
  });

  function createMockAdminDb(projectId: string | undefined) {
    const writes: Array<{ path: string; data: Record<string, unknown> }> = [];
    const mockBatch = {
      set: vi.fn((ref: { path: string }, data: Record<string, unknown>) => {
        writes.push({ path: ref.path, data });
      }),
      commit: vi.fn().mockResolvedValue(undefined),
    };

    const makeCollection = (prefix: string): any => ({
      doc: (id: string) => ({
        path: `${prefix}/${id}`,
        collection: (sub: string) => makeCollection(`${prefix}/${id}/${sub}`),
      }),
    });

    const db: any = {
      projectId,
      batch: vi.fn(() => mockBatch),
      collection: vi.fn((name: string) => makeCollection(name)),
    };

    return { db, mockBatch, writes };
  }

  it("rejects project mismatch for newly initialized Admin instance before creating any batch", async () => {
    process.env.VITE_FIREBASE_PROJECT_ID = "prod-target";
    const { db } = createMockAdminDb("wrong-prod-project");

    mocks.getApps.mockReturnValue([]);
    mocks.ensureAdminFirestoreForAutomation.mockReturnValue(db);
    mocks.readFileSync.mockReturnValue(
      JSON.stringify({ orders: [{ id: "o1", status: "scheduled" }] }) as any,
    );
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("exit");
    }) as never);

    await expect(
      runRestore(["backup.json", "--confirm-production", "--project=prod-target"]),
    ).rejects.toThrow("exit");

    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(db.batch).not.toHaveBeenCalled();
  });

  it("rejects project mismatch for a reused Admin instance even when env project matches", async () => {
    process.env.FIREBASE_PROJECT_ID = "prod-target";
    const { db } = createMockAdminDb(undefined);

    mocks.getApps.mockReturnValue([
      {
        name: "[DEFAULT]",
        options: { projectId: "reused-other-project" },
      } as any,
    ]);
    mocks.ensureAdminFirestoreForAutomation.mockReturnValue(db);
    mocks.readFileSync.mockReturnValue(
      JSON.stringify({ orders: [{ id: "o1", status: "scheduled" }] }) as any,
    );
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("exit");
    }) as never);

    await expect(
      runRestore(["backup.json", "--confirm-production", "--project=prod-target"]),
    ).rejects.toThrow("exit");

    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(db.batch).not.toHaveBeenCalled();
  });

  it("allows restore when resolved Admin DB projectId matches targetProject", async () => {
    const { db, mockBatch, writes } = createMockAdminDb("prod-target");

    mocks.getApps.mockReturnValue([
      {
        name: "[DEFAULT]",
        options: { projectId: "prod-target" },
      } as any,
    ]);
    mocks.ensureAdminFirestoreForAutomation.mockReturnValue(db);
    mocks.readFileSync.mockReturnValue(
      JSON.stringify({ orders: [{ id: "o1", status: "scheduled" }] }) as any,
    );
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("exit");
    }) as never);

    await expect(
      runRestore(["backup.json", "--confirm-production", "--project=prod-target"]),
    ).rejects.toThrow("exit");

    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(db.batch).toHaveBeenCalledTimes(1);
    expect(mockBatch.commit).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([
      { path: "orders/o1", data: { status: "scheduled" } },
    ]);
  });

  it("restores users/u1/addresses/home and users/u2/addresses/home with exact paths and stripped export metadata", async () => {
    const { db, mockBatch, writes } = createMockAdminDb("demo-test");

    const backupPayload = {
      "users/*/addresses": [
        {
          id: "home",
          parentId: "u1",
          label: "Home",
          line1: "123 Main St",
          city: "Mysuru",
          isDefault: true,
        },
        {
          id: "home",
          parentId: "u2",
          label: "Home",
          line1: "456 Palace Rd",
          city: "Mysuru",
          isDefault: true,
        },
      ],
    };

    await restoreBackupData(db, backupPayload);

    expect(db.collection).toHaveBeenCalledWith("users");
    expect(db.collection).not.toHaveBeenCalledWith("users/*");
    expect(db.collection).not.toHaveBeenCalledWith("users/*/addresses");
    expect(mockBatch.commit).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([
      {
        path: "users/u1/addresses/home",
        data: {
          label: "Home",
          line1: "123 Main St",
          city: "Mysuru",
          isDefault: true,
        },
      },
      {
        path: "users/u2/addresses/home",
        data: {
          label: "Home",
          line1: "456 Palace Rd",
          city: "Mysuru",
          isDefault: true,
        },
      },
    ]);
  });
});

describe("backupCrypto & verifyBackupManifest (Phase C)", () => {
  it("encrypts and decrypts payloads with AES-256-GCM and rejects tampering", () => {
    const plain = Buffer.from(JSON.stringify({ orders: [{ id: "o1" }] }), "utf-8");
    const enc = encryptBufferGcm(plain, "strong-test-passphrase");
    expect(enc.subarray(0, 5).toString("ascii")).toBe("MPBK1");
    expect(decryptBufferGcm(enc, "strong-test-passphrase").equals(plain)).toBe(true);

    // Flip a byte in ciphertext -> authentication tag verification must fail
    const tampered = Buffer.from(enc);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => decryptBufferGcm(tampered, "strong-test-passphrase")).toThrow();

    // Wrong passphrase must fail
    expect(() => decryptBufferGcm(enc, "wrong-passphrase")).toThrow();
  });

  it("verifies matching SHA-256 manifest and blocks mismatched checksums", () => {
    const raw = JSON.stringify({ users: [{ id: "u1" }] });
    const manifest: BackupManifest = {
      schemaVersion: 1,
      createdAtIst: "2027-01-02T01:30:00Z",
      projectId: "demo-test",
      encryption: "aes-256-gcm",
      files: [
        {
          filename: "backup.json",
          sha256: sha256Hex(raw),
          bytes: Buffer.byteLength(raw, "utf-8"),
          kind: "firestore",
          recordCount: 1,
        },
      ],
    };

    expect(() => verifyBackupManifest(raw, manifest, "backup.json")).not.toThrow();
    expect(() => verifyBackupManifest(raw + " ", manifest, "backup.json")).toThrow(/checksum mismatch/i);
    expect(() => verifyBackupManifest(raw, manifest, "missing.json")).toThrow(/not listed/i);
  });
});

