import { describe, it, expect, vi, beforeEach } from "vitest";
import { auditRepository } from "../auditRepository";
import { addDoc, getDoc, getDocs } from "firebase/firestore";

describe("auditRepository", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("logAction", () => {
    it("logs an action with details", async () => {
      vi.mocked(addDoc).mockResolvedValueOnce({ id: "doc-1" } as any);
      await auditRepository.logAction(
        "CREATE",
        "user-1",
        "admin",
        "John Doe",
        "entity-1",
        "Order",
        { amount: 100 },
      );
      expect(addDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          action: "CREATE",
          performedBy: "user-1",
          performedByRole: "admin",
          performedByName: "John Doe",
          entityId: "entity-1",
          entityType: "Order",
          details: { amount: 100 },
          ipAddress: null,
        }),
      );
    });

    it("logs an action without details", async () => {
      vi.mocked(addDoc).mockResolvedValueOnce({ id: "doc-2" } as any);
      await auditRepository.logAction(
        "DELETE",
        "user-2",
        "admin",
        "Jane Doe",
        "entity-2",
        "User",
      );
      expect(addDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          action: "DELETE",
          details: null,
        }),
      );
    });

    it("preserves 'system' role when caller established 'system' and profile lookup returns undefined (R5.15)", async () => {
      vi.mocked(getDoc).mockResolvedValueOnce(undefined as any);
      vi.mocked(addDoc).mockResolvedValueOnce({ id: "doc-sys-1" } as any);

      await auditRepository.logAction(
        "orders_generated",
        "system",
        "system",
        "System Auto-Generator",
        "run-1",
        "system",
      );

      expect(addDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          performedBy: "test-user",
          performedByRole: "system",
        }),
      );
    });

    it("preserves 'system' role when profile lookup throws (R5.15)", async () => {
      vi.mocked(getDoc).mockRejectedValueOnce(new Error("network failure"));
      vi.mocked(addDoc).mockResolvedValueOnce({ id: "doc-sys-2" } as any);

      await auditRepository.logAction(
        "orders_generated",
        "system",
        "system",
        "System Auto-Generator",
        "run-2",
        "system",
      );

      expect(addDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          performedBy: "test-user",
          performedByRole: "system",
        }),
      );
    });

    it("upgrades 'system' role to profile's actual role when lookup succeeds (R5.15)", async () => {
      vi.mocked(getDoc).mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ role: "admin" }),
      } as any);
      vi.mocked(addDoc).mockResolvedValueOnce({ id: "doc-sys-3" } as any);

      await auditRepository.logAction(
        "orders_generated",
        "system",
        "system",
        "System Auto-Generator",
        "run-3",
        "system",
      );

      expect(addDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          performedBy: "test-user",
          performedByRole: "admin",
        }),
      );
    });

    it("resolves empty actorRole from profile when available (R5.15)", async () => {
      vi.mocked(getDoc).mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ role: "accounts" }),
      } as any);
      vi.mocked(addDoc).mockResolvedValueOnce({ id: "doc-acct-1" } as any);

      await auditRepository.logAction(
        "invoice_updated",
        "test-user",
        "",
        "Accounts User",
        "inv-1",
        "invoice",
      );

      expect(addDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          performedBy: "test-user",
          performedByRole: "accounts",
        }),
      );
    });

    it("throws instead of defaulting to 'customer' when non-system actorRole cannot be resolved (R5.15)", async () => {
      vi.mocked(getDoc).mockResolvedValueOnce({
        exists: () => false,
        data: () => undefined,
      } as any);

      await expect(
        auditRepository.logAction(
          "invoice_updated",
          "test-user",
          "",
          "Unknown Actor",
          "inv-2",
          "invoice",
        ),
      ).rejects.toThrow("Failed to resolve actor role");

      expect(addDoc).not.toHaveBeenCalled();

      vi.mocked(getDoc).mockRejectedValueOnce(new Error("permission-denied"));
      await expect(
        auditRepository.logAction(
          "invoice_updated",
          "test-user",
          "",
          "Unknown Actor",
          "inv-3",
          "invoice",
        ),
      ).rejects.toThrow("permission-denied");
      expect(addDoc).not.toHaveBeenCalled();
    });
  });

  describe("getAuditLogs", () => {
    it("fetches logs without filters", async () => {
      vi.mocked(getDocs).mockResolvedValueOnce({
        docs: [{ data: () => ({ action: "CREATE" }) }],
        length: 1, // does not match pageSize (50), so lastDoc is null
      } as any);

      const res = await auditRepository.getAuditLogs({});
      expect(getDocs).toHaveBeenCalled();
      expect(res.logs).toHaveLength(1);
      expect(res.lastDoc).toBeNull();
    });

    it("fetches logs with action filter", async () => {
      vi.mocked(getDocs).mockResolvedValueOnce({ docs: [] } as any);
      await auditRepository.getAuditLogs({ action: "UPDATE" });
      expect(getDocs).toHaveBeenCalled();
    });

    it("fetches logs with userId filter", async () => {
      vi.mocked(getDocs).mockResolvedValueOnce({ docs: [] } as any);
      await auditRepository.getAuditLogs({ userId: "user-1" });
      expect(getDocs).toHaveBeenCalled();
    });

    it("fetches logs with startDate and endDate filters", async () => {
      vi.mocked(getDocs).mockResolvedValueOnce({ docs: [] } as any);
      await auditRepository.getAuditLogs({
        startDate: "2026-08-01",
        endDate: "2026-08-02",
      });
      expect(getDocs).toHaveBeenCalled();
    });

    it("returns lastDoc when pageSize is met", async () => {
      vi.mocked(getDocs).mockResolvedValueOnce({
        docs: Array.from({ length: 50 }, (_, i) => ({
          data: () => ({ id: i }),
        })),
        length: 50,
      } as any);

      const res = await auditRepository.getAuditLogs({}, 50);
      expect(res.logs).toHaveLength(50);
      expect(res.lastDoc).not.toBeNull();
    });

    it("uses lastDocSnap when provided", async () => {
      vi.mocked(getDocs).mockResolvedValueOnce({ docs: [] } as any);
      const fakeSnap = { id: "snap-1" } as any;
      await auditRepository.getAuditLogs({}, 50, fakeSnap);
      expect(getDocs).toHaveBeenCalled();
    });
  });
});
