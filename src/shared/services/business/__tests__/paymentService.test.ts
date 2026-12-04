import { describe, it, expect, vi, beforeEach } from "vitest";
import { runTransaction, getDoc, doc } from "firebase/firestore";
import { paymentService } from "../paymentService";
import { paymentRepository } from "../../firestore/paymentRepository";
import { userRepository } from "../../firestore/userRepository";
import { auditRepository } from "../../firestore/auditRepository";

describe("paymentService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(doc).mockImplementation(
      (_db: any, col: string, id?: string) =>
        ({ id: id || "mock-id", path: `${col}/${id}`, type: "doc" }) as any,
    );
  });

  describe("submitPayment", () => {
    it("submits a payment successfully and logs payment_submitted audit event", async () => {
      vi.spyOn(paymentRepository, "create").mockResolvedValue("pay1");
      vi.spyOn(userRepository, "list").mockResolvedValue([]);
      vi.spyOn(userRepository, "getById").mockResolvedValue({
        id: "c1",
        displayId: "CUST-1",
      } as any);
      const auditSpy = vi
        .spyOn(auditRepository, "logAction")
        .mockResolvedValue({} as any);

      const res = await paymentService.submitPayment(
        {
          subscriptionId: "sub1",
          amount: 1000,
          paymentMethod: "upi",
          referenceNumber: "123",
          paymentDate: "2026-08-01",
          billingMonth: "2026-08",
          purpose: "usage",
        },
        "c1",
        "Customer",
      );
      expect(res).toBe("pay1");
      expect(auditSpy).toHaveBeenCalledTimes(1);
      expect(auditSpy).toHaveBeenCalledWith(
        "payment_submitted",
        "c1",
        "customer",
        "Customer",
        "pay1",
        "payment",
        expect.objectContaining({
          amount: 1000,
          paymentMethod: "upi",
          referenceNumber: "123",
          purpose: "usage",
          subscriptionId: "sub1",
          customerId: "c1",
          billingMonth: "2026-08",
        }),
      );
    });

    it("skips admin /users listing query when caller is a customer", async () => {
      vi.spyOn(paymentRepository, "create").mockResolvedValue("pay-cust");
      const listSpy = vi.spyOn(userRepository, "list").mockResolvedValue([]);
      vi.spyOn(userRepository, "getById").mockResolvedValue({
        id: "c1",
        role: "customer",
        displayId: "CUST-1",
      } as any);
      vi.spyOn(auditRepository, "logAction").mockResolvedValue({} as any);

      const { auth } = await import("@/shared/lib/firebase");
      const origUser = (auth as any).currentUser;
      (auth as any).currentUser = { uid: "c1" };
      try {
        await paymentService.submitPayment(
          {
            subscriptionId: "sub1",
            amount: 500,
            paymentMethod: "upi",
            referenceNumber: "UTR-CUST",
            paymentDate: "2026-08-01",
            purpose: "usage",
            billingMonth: "2026-08",
          },
          "c1",
          "Customer",
        );
        expect(listSpy).not.toHaveBeenCalled();
      } finally {
        (auth as any).currentUser = origUser;
      }
    });
  });

  describe("approvePayment", () => {
    beforeEach(() => {
      vi.mocked(getDoc).mockImplementation(
        async () =>
          ({
            exists: () => true,
            data: () => ({
              id: "pay1",
              status: "pending",
              subscriptionId: "sub1",
              purpose: "security_deposit",
              amount: 1000,
              customerId: "c1",
              paymentMethod: "upi",
              referenceNumber: "UTR-999",
            }),
          }) as any,
      );
    });

    it("approves payment successfully when conditions are met and logs payment_received", async () => {
      const auditSpy = vi
        .spyOn(auditRepository, "logAction")
        .mockResolvedValue({} as any);

      vi.mocked(runTransaction).mockImplementation(async (_db: any, cb: any) => {
        const mockTransaction = {
          get: vi.fn().mockImplementation((ref) => {
            const refPath = (ref as any)?.path || "";
            if (refPath.includes("payments") || (ref as any)?.id === "pay1") {
              return Promise.resolve({
                exists: () => true,
                data: () => ({
                  id: "pay1",
                  status: "pending",
                  subscriptionId: "sub1",
                  purpose: "security_deposit",
                  amount: 1000,
                  customerId: "c1",
                  paymentMethod: "upi",
                  referenceNumber: "UTR-999",
                }),
              });
            }
            if (refPath.includes("subscriptions") || (ref as any)?.id === "sub1") {
              return Promise.resolve({
                exists: () => true,
                data: () => ({
                  status: "pending_payment",
                  depositAmount: 1000,
                  startDate: "2026-09-01",
                  endDate: "2026-09-30",
                }),
              });
            }
            return Promise.resolve({ exists: () => false });
          }),
          update: vi.fn(),
          set: vi.fn(),
        };
        await cb(mockTransaction);
        expect(mockTransaction.update).toHaveBeenCalledTimes(2);
        // Security deposit must NEVER create a paid revenue invoice
        expect(mockTransaction.set).not.toHaveBeenCalled();
      });

      await expect(
        paymentService.approvePayment(
          "pay1",
          "admin1",
          "Payment verified via bank statement",
          "Super Admin",
        ),
      ).resolves.not.toThrow();

      const receivedAuditCalls = auditSpy.mock.calls.filter(
        (c) => c[0] === "payment_received",
      );
      expect(receivedAuditCalls).toHaveLength(1);
      expect(receivedAuditCalls[0]).toEqual([
        "payment_received",
        "admin1",
        "admin",
        "Super Admin",
        "pay1",
        "payment",
        expect.objectContaining({
          amount: 1000,
          paymentMethod: "upi",
          referenceNumber: "UTR-999",
          purpose: "security_deposit",
          customerId: "c1",
          subscriptionId: "sub1",
          notes: "Payment verified via bank statement",
        }),
      ]);
    });

    it("rejects if payment already verified", async () => {
      vi.mocked(runTransaction).mockImplementation(async (_db: any, cb: any) => {
        const mockTransaction = {
          get: vi.fn().mockResolvedValue({
            exists: () => true,
            data: () => ({ status: "verified" }),
          }),
          update: vi.fn(),
          set: vi.fn(),
        };
        await cb(mockTransaction);
      });
      await expect(
        paymentService.approvePayment("pay1", "admin1"),
      ).rejects.toThrow("This payment has already been processed or verified.");
    });

    it("rejects if subscription is not pending_payment", async () => {
      vi.mocked(runTransaction).mockImplementation(async (_db: any, cb: any) => {
        const mockTransaction = {
          get: vi.fn().mockImplementation((ref) => {
            const refPath = (ref as any)?.path || "";
            if (refPath.includes("payments") || (ref as any)?.id === "pay1") {
              return Promise.resolve({
                exists: () => true,
                data: () => ({
                  status: "pending",
                  subscriptionId: "sub1",
                  purpose: "security_deposit",
                  amount: 1000,
                }),
              });
            }
            if (refPath.includes("subscriptions") || (ref as any)?.id === "sub1") {
              return Promise.resolve({
                exists: () => true,
                data: () => ({ status: "active", depositAmount: 1000 }),
              });
            }
            return Promise.resolve({ exists: () => false });
          }),
        };
        await cb(mockTransaction);
      });
      await expect(
        paymentService.approvePayment("pay1", "admin1"),
      ).rejects.toThrow("Subscription is not in a pending payment state.");
    });

    it("rejects if missing subscription", async () => {
      vi.mocked(runTransaction).mockImplementation(async (_db: any, cb: any) => {
        const mockTransaction = {
          get: vi.fn().mockImplementation((ref) => {
            const refPath = (ref as any)?.path || "";
            if (refPath.includes("payments") || (ref as any)?.id === "pay1") {
              return Promise.resolve({
                exists: () => true,
                data: () => ({
                  status: "pending",
                  subscriptionId: "sub1",
                  purpose: "security_deposit",
                  amount: 1000,
                }),
              });
            }
            return Promise.resolve({ exists: () => false });
          }),
        };
        await cb(mockTransaction);
      });
      await expect(
        paymentService.approvePayment("pay1", "admin1"),
      ).rejects.toThrow("Referenced subscription not found.");
    });

    it("rejects if security deposit amount does not match", async () => {
      vi.mocked(runTransaction).mockImplementation(async (_db: any, cb: any) => {
        const mockTransaction = {
          get: vi.fn().mockImplementation((ref) => {
            const refPath = (ref as any)?.path || "";
            if (refPath.includes("payments") || (ref as any)?.id === "pay1") {
              return Promise.resolve({
                exists: () => true,
                data: () => ({
                  status: "pending",
                  subscriptionId: "sub1",
                  purpose: "security_deposit",
                  amount: 500,
                }),
              });
            }
            if (refPath.includes("subscriptions") || (ref as any)?.id === "sub1") {
              return Promise.resolve({
                exists: () => true,
                data: () => ({ status: "pending_payment", depositAmount: 1000 }),
              });
            }
            return Promise.resolve({ exists: () => false });
          }),
        };
        await cb(mockTransaction);
      });
      await expect(
        paymentService.approvePayment("pay1", "admin1"),
      ).rejects.toThrow(
        "Payment amount does not match required security deposit.",
      );
    });

    it("rejects if activation payment purpose is not security_deposit", async () => {
      vi.mocked(getDoc).mockImplementation(
        async () =>
          ({
            exists: () => true,
            data: () => ({
              id: "pay1",
              status: "pending",
              subscriptionId: "sub1",
              purpose: "usage",
              amount: 500,
              customerId: "c1",
            }),
          }) as any,
      );

      vi.mocked(runTransaction).mockImplementation(async (_db: any, cb: any) => {
        const mockTransaction = {
          get: vi.fn().mockImplementation((ref) => {
            const refPath = (ref as any)?.path || "";
            if (refPath.includes("payments") || (ref as any)?.id === "pay1") {
              return Promise.resolve({
                exists: () => true,
                data: () => ({
                  id: "pay1",
                  status: "pending",
                  subscriptionId: "sub1",
                  purpose: "usage",
                  amount: 500,
                }),
              });
            }
            if (refPath.includes("subscriptions") || (ref as any)?.id === "sub1") {
              return Promise.resolve({
                exists: () => true,
                data: () => ({ status: "pending_payment", depositAmount: 1000 }),
              });
            }
            return Promise.resolve({ exists: () => false });
          }),
        };
        await cb(mockTransaction);
      });
      await expect(
        paymentService.approvePayment("pay1", "admin1"),
      ).rejects.toThrow("Activation requires a security deposit payment.");
    });

    it("rejects when payment customerId does not match subscription customerId and performs no transaction writes", async () => {
      vi.mocked(getDoc).mockImplementation(
        async () =>
          ({
            exists: () => true,
            data: () => ({
              id: "pay1",
              status: "pending",
              subscriptionId: "sub1",
              purpose: "usage",
              amount: 500,
              customerId: "cust-attacker",
            }),
          }) as any,
      );

      let mockTransaction: any;
      vi.mocked(runTransaction).mockImplementation(async (_db: any, cb: any) => {
        mockTransaction = {
          get: vi.fn().mockImplementation((ref) => {
            const refPath = (ref as any)?.path || "";
            if (refPath.includes("payments") || (ref as any)?.id === "pay1") {
              return Promise.resolve({
                exists: () => true,
                data: () => ({
                  id: "pay1",
                  status: "pending",
                  subscriptionId: "sub1",
                  purpose: "usage",
                  amount: 500,
                  customerId: "cust-attacker",
                }),
              });
            }
            if (refPath.includes("subscriptions") || (ref as any)?.id === "sub1") {
              return Promise.resolve({
                exists: () => true,
                data: () => ({
                  id: "sub1",
                  status: "active",
                  customerId: "cust-victim",
                  depositAmount: 1000,
                }),
              });
            }
            return Promise.resolve({ exists: () => false });
          }),
          update: vi.fn(),
          set: vi.fn(),
          delete: vi.fn(),
        };
        await cb(mockTransaction);
      });

      await expect(
        paymentService.approvePayment("pay1", "admin1"),
      ).rejects.toThrow("Payment customer does not match subscription customer.");

      expect(mockTransaction.update).not.toHaveBeenCalled();
      expect(mockTransaction.set).not.toHaveBeenCalled();
      expect(mockTransaction.delete).not.toHaveBeenCalled();
    });

    it("rejects when payment customerId is missing and subscription has a customerId", async () => {
      vi.mocked(getDoc).mockImplementation(
        async () =>
          ({
            exists: () => true,
            data: () => ({
              id: "pay1",
              status: "pending",
              subscriptionId: "sub1",
              purpose: "usage",
              amount: 500,
              // customerId is intentionally omitted
            }),
          }) as any,
      );

      let mockTransaction: any;
      vi.mocked(runTransaction).mockImplementation(async (_db: any, cb: any) => {
        mockTransaction = {
          get: vi.fn().mockImplementation((ref) => {
            const refPath = (ref as any)?.path || "";
            if (refPath.includes("payments") || (ref as any)?.id === "pay1") {
              return Promise.resolve({
                exists: () => true,
                data: () => ({
                  id: "pay1",
                  status: "pending",
                  subscriptionId: "sub1",
                  purpose: "usage",
                  amount: 500,
                  // customerId is intentionally omitted
                }),
              });
            }
            if (refPath.includes("subscriptions") || (ref as any)?.id === "sub1") {
              return Promise.resolve({
                exists: () => true,
                data: () => ({
                  id: "sub1",
                  status: "active",
                  customerId: "cust-victim",
                  depositAmount: 1000,
                }),
              });
            }
            return Promise.resolve({ exists: () => false });
          }),
          update: vi.fn(),
          set: vi.fn(),
          delete: vi.fn(),
        };
        await cb(mockTransaction);
      });

      await expect(
        paymentService.approvePayment("pay1", "admin1"),
      ).rejects.toThrow("Payment customer does not match subscription customer.");

      expect(mockTransaction.update).not.toHaveBeenCalled();
      expect(mockTransaction.set).not.toHaveBeenCalled();
      expect(mockTransaction.delete).not.toHaveBeenCalled();
    });
  });

  describe("rejectPayment", () => {
    it("rejects payment successfully and logs payment_rejected with complete metadata and reason", async () => {
      const auditSpy = vi
        .spyOn(auditRepository, "logAction")
        .mockResolvedValue({} as any);

      vi.mocked(runTransaction).mockImplementation(async (_db: any, cb: any) => {
        const mockTransaction = {
          get: vi.fn().mockImplementation(() => {
            return Promise.resolve({
              exists: () => true,
              data: () => ({
                id: "pay1",
                status: "pending",
                amount: 1500,
                paymentMethod: "bank_transfer",
                referenceNumber: "REF-987654",
                purpose: "usage",
                customerId: "cust-1",
                subscriptionId: "sub-1",
              }),
            });
          }),
          update: vi.fn(),
        };
        await cb(mockTransaction);
      });

      const rejected = await paymentService.rejectPayment(
        "pay1",
        "admin-42",
        "Invalid transaction reference",
        "Finance Officer",
      );

      expect(rejected.amount).toBe(1500);
      const rejectedCalls = auditSpy.mock.calls.filter(
        (c) => c[0] === "payment_rejected",
      );
      expect(rejectedCalls).toHaveLength(1);
      expect(rejectedCalls[0]).toEqual([
        "payment_rejected",
        "admin-42",
        "admin",
        "Finance Officer",
        "pay1",
        "payment",
        {
          amount: 1500,
          paymentMethod: "bank_transfer",
          referenceNumber: "REF-987654",
          purpose: "usage",
          customerId: "cust-1",
          subscriptionId: "sub-1",
          reason: "Invalid transaction reference",
        },
      ]);
    });

    it("throws when attempting to reject a non-pending payment", async () => {
      vi.mocked(runTransaction).mockImplementation(async (_db: any, cb: any) => {
        const mockTransaction = {
          get: vi.fn().mockResolvedValue({
            exists: () => true,
            data: () => ({
              id: "pay1",
              status: "verified",
              amount: 1500,
            }),
          }),
          update: vi.fn(),
        };
        await cb(mockTransaction);
      });

      await expect(
        paymentService.rejectPayment("pay1", "admin-42", "Late rejection"),
      ).rejects.toThrow("Cannot reject payment with status verified. Only pending payments can be rejected.");
    });

    it("rejects approval before writing payment status when matched invoice is a draft", async () => {
      let paymentUpdated = false;
      vi.mocked(getDoc).mockImplementation((ref: any) => {
        if (ref.path?.includes("payments/")) {
          return Promise.resolve({
            exists: () => true,
            id: "pay-draft",
            data: () => ({
              id: "pay-draft",
              subscriptionId: "sub-1",
              customerId: "cust-1",
              invoiceId: "inv-draft",
              amount: 1000,
              purpose: "usage",
              status: "pending",
            }),
          } as any);
        }
        if (ref.path?.includes("invoices/")) {
          return Promise.resolve({
            exists: () => true,
            id: "inv-draft",
            data: () => ({
              id: "inv-draft",
              customerId: "cust-1",
              status: "draft",
              totalAmount: 1000,
            }),
          } as any);
        }
        return Promise.resolve({ exists: () => false } as any);
      });
      vi.mocked(runTransaction).mockImplementation(async (_db: any, cb: any) => {
        const mockTransaction = {
          get: vi.fn().mockImplementation((ref: any) => {
            if (ref.path?.includes("payments/")) {
              return Promise.resolve({
                exists: () => true,
                data: () => ({
                  id: "pay-draft",
                  subscriptionId: "sub-1",
                  customerId: "cust-1",
                  invoiceId: "inv-draft",
                  amount: 1000,
                  purpose: "usage",
                  status: "pending",
                }),
              });
            }
            if (ref.path?.includes("subscriptions/")) {
              return Promise.resolve({
                exists: () => true,
                data: () => ({ id: "sub-1", customerId: "cust-1", status: "active" }),
              });
            }
            return Promise.resolve({
              exists: () => true,
              data: () => ({ id: "inv-draft", customerId: "cust-1", status: "draft", totalAmount: 1000 }),
            });
          }),
          update: vi.fn(() => {
            paymentUpdated = true;
          }),
          set: vi.fn(),
        };
        await cb(mockTransaction);
      });

      await expect(
        paymentService.approvePayment("pay-draft", "admin-42"),
      ).rejects.toThrow("Cannot approve payment linked to a draft invoice");
      expect(paymentUpdated).toBe(false);
    });

    it("rejects duplicate submitPayment when a pending payment already exists for the same invoice", async () => {
      vi.mocked(getDoc).mockImplementation((ref: any) => {
        if (ref.path?.includes("invoices/")) {
          return Promise.resolve({
            exists: () => true,
            id: "inv-dup",
            data: () => ({
              id: "inv-dup",
              customerId: "cust-1",
              status: "issued",
              totalAmount: 500,
            }),
          } as any);
        }
        return Promise.resolve({ exists: () => false } as any);
      });
      vi.spyOn(paymentRepository, "getByCustomerId").mockResolvedValueOnce([
        { id: "pay-existing", invoiceId: "inv-dup", status: "pending" } as any,
      ]);

      await expect(
        paymentService.submitPayment(
          {
            subscriptionId: "sub-1",
            invoiceId: "inv-dup",
            billingMonth: "2026-09",
            amount: 500,
            paymentMethod: "upi",
            referenceNumber: "UTR123",
            paymentDate: "2026-09-01",
            purpose: "usage",
          },
          "cust-1",
          "Customer",
        ),
      ).rejects.toThrow("A pending payment for this invoice is already awaiting verification");
    });

    it("R5.10: enforces atomic paymentLocks/{invoiceId} uniqueness under concurrent submitPayment calls and releases lock on approve/reject", async () => {
      const store = new Map<string, any>();
      store.set("invoices/inv-race", {
        id: "inv-race",
        invoiceNumber: "INV-RACE",
        customerId: "cust-1",
        subscriptionId: "sub-1",
        status: "issued",
        totalAmount: 1000,
        paidAmount: 0,
        collectedAmount: 0,
      });
      store.set("subscriptions/sub-1", {
        id: "sub-1",
        customerId: "cust-1",
        status: "active",
      });

      vi.spyOn(userRepository, "getById").mockResolvedValue({
        id: "cust-1",
        role: "customer",
        displayId: "MP-001",
      } as any);
      vi.spyOn(paymentRepository, "getByCustomerId").mockResolvedValue([]);
      vi.spyOn(auditRepository, "logAction").mockResolvedValue({} as any);

      vi.mocked(getDoc).mockImplementation(async (ref: any) => {
        const key = ref?.path || `${ref?.collectionName}/${ref?.id}`;
        const data = store.get(key);
        return {
          exists: () => Boolean(data),
          data: () => (data ? { ...data } : undefined),
        } as any;
      });

      // Serialized transactional simulation modeling Firestore optimistic concurrency on paymentLocks/{invoiceId}
      let txnChain = Promise.resolve();
      vi.mocked(runTransaction).mockImplementation(async (_db: any, cb: any) => {
        const next = txnChain.then(async () => {
          const stagedSets = new Map<string, any>();
          const stagedUpdates = new Map<string, any>();
          const stagedDeletes = new Set<string>();
          const mockTxn = {
            get: vi.fn(async (ref: any) => {
              const key = ref?.path || `${ref?.collectionName}/${ref?.id}`;
              const data = store.get(key);
              return {
                exists: () => Boolean(data),
                data: () => (data ? { ...data } : undefined),
              };
            }),
            set: vi.fn((ref: any, data: any) => {
              const key = ref?.path || `${ref?.collectionName}/${ref?.id}`;
              stagedSets.set(key, data);
            }),
            update: vi.fn((ref: any, data: any) => {
              const key = ref?.path || `${ref?.collectionName}/${ref?.id}`;
              stagedUpdates.set(key, data);
            }),
            delete: vi.fn((ref: any) => {
              const key = ref?.path || `${ref?.collectionName}/${ref?.id}`;
              stagedDeletes.add(key);
            }),
          };
          const result = await cb(mockTxn);
          for (const [k, v] of stagedSets.entries()) store.set(k, v);
          for (const [k, v] of stagedUpdates.entries()) {
            store.set(k, { ...(store.get(k) || {}), ...v });
          }
          for (const k of stagedDeletes.values()) store.delete(k);
          return result;
        });
        txnChain = next.catch(() => {});
        return next;
      });

      // Bypass in-memory Set on second concurrent caller by calling with distinct customer-tab race simulation
      // First caller starts and holds the transaction; second caller runs after inFlightInvoiceSubmissions check or concurrently via Promise.all
      const payload = {
        subscriptionId: "sub-1",
        invoiceId: "inv-race",
        billingMonth: "2026-09",
        amount: 500,
        paymentMethod: "upi" as const,
        referenceNumber: "UTR-RACE-1",
        paymentDate: "2026-09-01",
        purpose: "usage" as const,
      };

      // Simulate two tabs racing simultaneously by clearing inFlightInvoiceSubmissions right before the 2nd invocation
      const p1 = paymentService.submitPayment(payload, "cust-1", "Customer");
      (paymentService as any).inFlightInvoiceSubmissions.clear();
      const p2 = paymentService.submitPayment(
        { ...payload, referenceNumber: "UTR-RACE-2" },
        "cust-1",
        "Customer",
      );

      const results = await Promise.allSettled([p1, p2]);
      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason.message).toContain(
        "A pending payment for this invoice is already awaiting verification",
      );

      const firstPaymentId = (fulfilled[0] as PromiseFulfilledResult<string>).value;
      const lockDoc = store.get("paymentLocks/inv-race");
      expect(lockDoc).toEqual(
        expect.objectContaining({
          customerId: "cust-1",
          invoiceId: "inv-race",
          paymentId: firstPaymentId,
          status: "pending",
        }),
      );

      // Rejecting the payment deletes paymentLocks/{invoiceId}, permitting re-submission
      await paymentService.rejectPayment(firstPaymentId, "admin-1", "Wrong UTR");
      expect(store.has("paymentLocks/inv-race")).toBe(false);

      const secondPaymentId = await paymentService.submitPayment(
        { ...payload, referenceNumber: "UTR-RETRY" },
        "cust-1",
        "Customer",
      );
      expect(typeof secondPaymentId).toBe("string");
      expect(store.has("paymentLocks/inv-race")).toBe(true);

      // Approving the payment also deletes paymentLocks/{invoiceId}
      await paymentService.approvePayment(secondPaymentId, "admin-1");
      expect(store.has("paymentLocks/inv-race")).toBe(false);
    });

    it("R5.5: approvePayment triggers billingService.reconcileCancelledOrdersForIssuedInvoices before settling invoice", async () => {
      const { billingService } = await import("../billingService");
      const reconcileSpy = vi
        .spyOn(billingService, "reconcileCancelledOrdersForIssuedInvoices")
        .mockResolvedValueOnce({
          invoicesChecked: 1,
          invoicesAdjusted: 1,
          totalDeducted: 100,
        });

      const store = new Map<string, any>();
      store.set("payments/pay-rec", {
        id: "pay-rec",
        status: "pending",
        subscriptionId: "sub-rec",
        invoiceId: "inv-rec",
        customerId: "cust-rec",
        customerName: "Cust",
        purpose: "usage",
        amount: 900,
        paymentMethod: "upi",
        referenceNumber: "UTR-REC",
      });
      store.set("subscriptions/sub-rec", {
        id: "sub-rec",
        customerId: "cust-rec",
        status: "active",
      });
      store.set("invoices/inv-rec", {
        id: "inv-rec",
        invoiceNumber: "INV-REC",
        customerId: "cust-rec",
        subscriptionId: "sub-rec",
        status: "issued",
        totalAmount: 900, // Adjusted from 1000 -> 900 by reconciliation
        paidAmount: 0,
        collectedAmount: 0,
      });

      vi.spyOn(auditRepository, "logAction").mockResolvedValue({} as any);
      vi.mocked(getDoc).mockImplementation(async (ref: any) => {
        const key = ref?.path || `${ref?.collectionName}/${ref?.id}`;
        const data = store.get(key);
        return {
          exists: () => Boolean(data),
          data: () => (data ? { ...data } : undefined),
        } as any;
      });
      vi.mocked(runTransaction).mockImplementation(async (_db: any, cb: any) => {
        const mockTxn = {
          get: vi.fn(async (ref: any) => {
            const key = ref?.path || `${ref?.collectionName}/${ref?.id}`;
            const data = store.get(key);
            return {
              exists: () => Boolean(data),
              data: () => (data ? { ...data } : undefined),
            };
          }),
          set: vi.fn((ref: any, data: any) => {
            store.set(ref?.path || `${ref?.collectionName}/${ref?.id}`, data);
          }),
          update: vi.fn((ref: any, data: any) => {
            const key = ref?.path || `${ref?.collectionName}/${ref?.id}`;
            store.set(key, { ...(store.get(key) || {}), ...data });
          }),
          delete: vi.fn((ref: any) => {
            store.delete(ref?.path || `${ref?.collectionName}/${ref?.id}`);
          }),
        };
        return await cb(mockTxn);
      });

      await paymentService.approvePayment("pay-rec", "admin-1");

      expect(reconcileSpy).toHaveBeenCalledWith({
        customerId: "cust-rec",
        subscriptionId: "sub-rec",
        invoiceId: "inv-rec",
        actorUid: "admin-1",
      });
      expect(store.get("invoices/inv-rec").status).toBe("paid");
      expect(store.get("invoices/inv-rec").paidAmount).toBe(900);
      reconcileSpy.mockRestore();
    });
  });
});
