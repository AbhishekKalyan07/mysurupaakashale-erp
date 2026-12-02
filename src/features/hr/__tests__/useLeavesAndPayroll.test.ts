import { describe, it, expect, vi, beforeEach } from "vitest";
import { useUpdateLeaveStatus } from "../hooks/useLeaves";
import { useGeneratePayroll, usePaySalary } from "../hooks/usePayroll";
import { leaveRepository } from "@/shared/services/firestore/leaveRepository";
import { payrollRepository } from "@/shared/services/firestore/payrollRepository";
import { getDocs, writeBatch, runTransaction } from "firebase/firestore";

vi.mock("@tanstack/react-query", () => ({
  useQuery: vi.fn(),
  useQueryClient: vi.fn(() => ({
    invalidateQueries: vi.fn(),
  })),
  useMutation: vi.fn((config) => ({
    mutateAsync: config.mutationFn,
  })),
}));

vi.mock("@/features/auth/hooks/useAuth", () => ({
  useAuth: vi.fn(() => ({ role: "admin" })),
}));

vi.mock("firebase/auth", () => ({
  getAuth: vi.fn(() => ({
    currentUser: { uid: "admin-1", displayName: "Admin" },
  })),
}));

vi.mock("@/shared/lib/firebase", () => ({
  db: {},
}));

vi.mock("@/shared/services/firestore/auditRepository", () => ({
  auditRepository: {
    logAction: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("@/shared/services/firestore/notificationRepository", () => ({
  notificationRepository: {
    createNotification: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("@/shared/services/firestore/leaveRepository", () => ({
  leaveRepository: {
    update: vi.fn().mockResolvedValue(undefined),
    getById: vi.fn(),
  },
}));

vi.mock("@/shared/services/firestore/payrollRepository", () => ({
  payrollRepository: {
    getPayrollByMonth: vi.fn(),
    create: vi.fn().mockResolvedValue(undefined),
  },
  salaryProfileRepository: {},
  salaryAdvanceRepository: {},
}));

const mockBatchUpdate = vi.fn();
const mockBatchCommit = vi.fn().mockResolvedValue(undefined);

vi.mock("firebase/firestore", () => ({
  Timestamp: { now: vi.fn() },
  serverTimestamp: vi.fn(() => "SERVER_TS"),
  collection: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  doc: vi.fn((_db, col, id) => ({ path: `${col}/${id}`, id })),
  getDocs: vi.fn(),
  writeBatch: vi.fn(() => ({
    update: mockBatchUpdate,
    commit: mockBatchCommit,
  })),
  runTransaction: vi.fn(),
}));

describe("HR Remediations: useLeaves & usePayroll", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("useUpdateLeaveStatus only unassigns reassignable order statuses and chunks writeBatch at 400", async () => {
    vi.mocked(leaveRepository.getById).mockResolvedValue({
      id: "leave-1",
      staffId: "driver-1",
      startDate: "2026-10-01",
      endDate: "2026-10-03",
    } as any);

    const docs = [
      // 405 reassignable orders (should split into 2 batches: 400 + 5)
      ...Array.from({ length: 405 }, (_, i) => ({
        ref: { id: `ord-sched-${i}` },
        data: () => ({ status: i % 2 === 0 ? "scheduled" : "ready_for_pickup" }),
      })),
      // Terminal / in-flight orders that must NOT be unassigned
      { ref: { id: "ord-delivered" }, data: () => ({ status: "delivered" }) },
      { ref: { id: "ord-out" }, data: () => ({ status: "out_for_delivery" }) },
      { ref: { id: "ord-cancelled" }, data: () => ({ status: "cancelled" }) },
    ];

    vi.mocked(getDocs).mockResolvedValue({
      empty: false,
      size: docs.length,
      docs,
    } as any);

    const mutation = useUpdateLeaveStatus();
    await mutation.mutateAsync({ id: "leave-1", status: "approved" });

    expect(writeBatch).toHaveBeenCalledTimes(2);
    expect(mockBatchCommit).toHaveBeenCalledTimes(2);
    expect(mockBatchUpdate).toHaveBeenCalledTimes(405);
    expect(mockBatchUpdate).not.toHaveBeenCalledWith(
      { id: "ord-delivered" },
      expect.anything(),
    );
    expect(mockBatchUpdate).not.toHaveBeenCalledWith(
      { id: "ord-out" },
      expect.anything(),
    );
  });

  it("useGeneratePayroll blocks duplicate (staffId, month) payroll records", async () => {
    vi.mocked(payrollRepository.getPayrollByMonth).mockResolvedValue([
      { id: "pay-existing", staffId: "staff-1", month: "2026-10" } as any,
    ]);

    const genMutation = useGeneratePayroll();
    await expect(
      genMutation.mutateAsync({
        staffId: "staff-1",
        staffName: "Ravi",
        month: "2026-10",
        basicSalary: 15000,
        workingDays: 22,
        presentDays: 22,
        overtimeHours: 0,
        overtimeRate: 100,
        bonus: 0,
        deductions: 0,
        deductionReason: "",
        grossSalary: 15000,
        netSalary: 15000,
      }),
    ).rejects.toThrow("Payroll has already been generated");
    expect(payrollRepository.create).not.toHaveBeenCalled();
  });

  it("usePaySalary recomputes advanceDeduction authoritatively from pending advanceDocs inside transaction", async () => {
    const txnUpdate = vi.fn();
    vi.mocked(runTransaction).mockImplementation(async (_db, cb: any) => {
      const txn = {
        get: vi.fn(
          async (
            ref: any,
          ): Promise<{
            exists: () => boolean;
            id?: string;
            data?: () => Record<string, any>;
          }> => {
            if (ref.path === "payroll/pay-1") {
              return {
                exists: () => true,
                data: () => ({
                  id: "pay-1",
                  staffId: "staff-1",
                  month: "2026-10",
                  status: "approved",
                  netSalary: 20000,
                }),
              };
            }
            if (ref.path === "salaryAdvances/adv-1") {
              return {
                exists: () => true,
                id: "adv-1",
                data: () => ({
                  staffId: "staff-1",
                  status: "pending",
                  payrollMonth: "2026-10",
                  amount: 3500,
                }),
              };
            }
            return { exists: () => false };
          },
        ),
        update: txnUpdate,
      };
      await cb(txn);
    });

    const payMutation = usePaySalary();
    await payMutation.mutateAsync({
      payrollId: "pay-1",
      amountPaid: 16500,
      advanceDeduction: 0, // tampered client value — must be overridden by 3500
      otherAdjustments: 0,
      advancesToDeduct: ["adv-1"],
    });

    expect(txnUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ id: "pay-1" }),
      expect.objectContaining({
        advanceDeduction: 3500,
        suggestedPayable: 16500,
      }),
    );
  });
});
