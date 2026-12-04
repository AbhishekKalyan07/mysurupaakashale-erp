import { describe, it, expect, vi, beforeEach } from "vitest";
import * as Sentry from "@sentry/react";

vi.mock("@sentry/react", () => ({
  addBreadcrumb: vi.fn(),
  captureMessage: vi.fn(),
  captureException: vi.fn(),
  setUser: vi.fn(),
}));

describe("logger PII sanitization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("redacts top-level and nested PII keys before console logging", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const { logger } = await import("../logger");

    logger.info("Customer payment event", {
      userId: "u1",
      email: "user@example.com",
      phone: "9876543210",
      address: "123 Main St",
      fullName: "Ravi Kumar",
      customerName: "Ravi Kumar",
      referenceNumber: "UTR123456",
      upi: "ravi@upi",
      bankAccountNumber: "1234567890",
      bankIfsc: "SBIN0001234",
      bankName: "SBI",
      bankAccountHolder: "Ravi Kumar",
      nested: {
        customerPhone: "9999999999",
        safeField: "ok",
      },
    });

    expect(infoSpy).toHaveBeenCalledTimes(1);
    const loggedStr = infoSpy.mock.calls[0][0] as string;
    expect(loggedStr).not.toContain("user@example.com");
    expect(loggedStr).not.toContain("9876543210");
    expect(loggedStr).not.toContain("123 Main St");
    expect(loggedStr).not.toContain("Ravi Kumar");
    expect(loggedStr).not.toContain("UTR123456");
    expect(loggedStr).not.toContain("ravi@upi");
    expect(loggedStr).not.toContain("1234567890");
    expect(loggedStr).not.toContain("SBIN0001234");
    expect(loggedStr).not.toContain("9999999999");
    expect(loggedStr).toContain("ok");
    expect(loggedStr).toContain("[REDACTED]");
    infoSpy.mockRestore();
  });

  it("strips extra properties on Error instances before sending to Sentry", async () => {
    vi.stubEnv("DEV", false as any);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { logger } = await import("../logger");

    const dirtyErr: any = new Error("Payment failed");
    dirtyErr.phone = "9876543210";
    dirtyErr.bankAccount = "12345";

    logger.error(dirtyErr, { email: "secret@example.com", orderId: "ord-1" });

    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    const sentErr = vi.mocked(Sentry.captureException).mock.calls[0][0] as any;
    expect(sentErr.message).toBe("Payment failed");
    expect(sentErr.phone).toBeUndefined();
    expect(sentErr.bankAccount).toBeUndefined();
    errSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("serializes valid Dates as ISO strings and invalid Dates as null", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const { logger } = await import("../logger");

    const validDate = new Date("2026-01-15T10:30:00.000Z");
    const invalidDate = new Date("not-a-valid-date");

    expect(() =>
      logger.info("Date serialization test", {
        validDate,
        invalidDate,
      }),
    ).not.toThrow();

    expect(infoSpy).toHaveBeenCalledTimes(1);
    const loggedStr = infoSpy.mock.calls[0][0] as string;
    expect(loggedStr).toContain('"validDate":"2026-01-15T10:30:00.000Z"');
    expect(loggedStr).toContain('"invalidDate":null');
    infoSpy.mockRestore();
  });
});
