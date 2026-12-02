import { describe, it, expect } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { hydrateFirestoreTimestamps } from "../restore";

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

