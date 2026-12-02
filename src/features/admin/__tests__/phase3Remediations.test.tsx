import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { NON_ADMIN_STAFF_ROLES, STAFF_ROLES } from "@/shared/constants/roles";
import { useExportAuditLogs } from "../hooks/useAuditLogs";
import { auditRepository } from "@/shared/services/firestore/auditRepository";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return actual;
});

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>();
  return {
    ...actual,
    useMutation: vi.fn((config) => ({
      mutateAsync: config.mutationFn,
    })),
  };
});

vi.mock("@/shared/services/firestore/auditRepository", () => ({
  auditRepository: {
    getAuditLogs: vi.fn(),
  },
}));

vi.mock("../utils/auditReferenceResolver", () => ({
  resolveAuditReferences: vi.fn().mockResolvedValue({}),
}));

describe("Phase 3 Admin Remediations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("NON_ADMIN_STAFF_ROLES excludes admin while STAFF_ROLES retains it", () => {
    expect(STAFF_ROLES).toContain("admin");
    expect(NON_ADMIN_STAFF_ROLES).not.toContain("admin");
    expect(NON_ADMIN_STAFF_ROLES).toEqual([
      "kitchen",
      "delivery_partner",
      "accounts",
    ]);
  });

  it("CreateStaffModal and EditStaffModal use NON_ADMIN_STAFF_ROLES", () => {
    const createContent = readFileSync(
      resolve(
        process.cwd(),
        "src/features/admin/components/CreateStaffModal.tsx",
      ),
      "utf-8",
    );
    const editContent = readFileSync(
      resolve(
        process.cwd(),
        "src/features/admin/components/EditStaffModal.tsx",
      ),
      "utf-8",
    );
    expect(createContent).toContain("NON_ADMIN_STAFF_ROLES");
    expect(editContent).toContain("NON_ADMIN_STAFF_ROLES");
  });

  it("AdminPricingPage submits nested pricing.standard structure and hydrates via normalizeBasePricingMatrix", () => {
    const content = readFileSync(
      resolve(process.cwd(), "src/features/admin/pages/AdminPricingPage.tsx"),
      "utf-8",
    );
    expect(content).toContain("normalizeBasePricingMatrix");
    expect(content).toContain("standard: {");
    expect(content).toContain("all_three: bld");
  });

  it("AdminOrdersPage guards Cancel Today Meal with order.date === getTodayIST()", () => {
    const content = readFileSync(
      resolve(process.cwd(), "src/features/admin/pages/AdminOrdersPage.tsx"),
      "utf-8",
    );
    expect(content).toContain("order.date === getTodayIST()");
    expect(content).toContain("order.date !== getTodayIST()");
  });

  it("PaymentVerificationPage and AdminSubscriptionsPage enforce modal dialog ARIA, focus trap, scroll lock, and safe screenshot URLs", () => {
    for (const file of [
      "src/features/admin/pages/PaymentVerificationPage.tsx",
      "src/features/admin/pages/AdminSubscriptionsPage.tsx",
    ]) {
      const content = readFileSync(resolve(process.cwd(), file), "utf-8");
      expect(content).toContain('role="dialog"');
      expect(content).toContain('aria-modal="true"');
      expect(content).toContain("useFocusTrap");
      expect(content).toContain("useScrollLock");
      expect(content).toContain("isSafeScreenshotUrl");
    }
  });

  it("useExportAuditLogs sanitizes all CSV cells against spreadsheet formula injection", async () => {
    vi.mocked(auditRepository.getAuditLogs).mockResolvedValue({
      logs: [
        {
          id: "log-1",
          timestamp: { seconds: 1700000000 } as any,
          action: "=CMD()",
          performedBy: "u1",
          performedByName: "+Admin",
          performedByRole: "@admin",
          entityType: "-order",
          entityId: "ord-1",
          details: { note: "=1+1" },
        } as any,
      ],
      lastDoc: null,
    });

    const exporter = useExportAuditLogs();
    const csv = await exporter.mutateAsync({});
    const lines = csv.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"\'=CMD()"');
    expect(lines[1]).toContain('"\'+Admin"');
    expect(lines[1]).toContain('"\'@admin"');
    expect(lines[1]).toContain('"\'-order"');
  });
});
