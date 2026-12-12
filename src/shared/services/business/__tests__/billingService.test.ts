import { describe, it, expect, vi, beforeEach } from "vitest";
import { subscriptionRepository } from "@/shared/services/firestore/subscriptionRepository";
import { orderRepository } from "@/shared/services/firestore/orderRepository";

vi.mock("@/shared/lib/firebase", () => ({
  functions: {},

  db: {},
}));

vi.mock("firebase/firestore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("firebase/firestore")>();
  return {
    ...actual,
    runTransaction: vi.fn(async (_db, cb) => {
      const txn = {
        get: vi.fn().mockResolvedValue({ exists: () => false }),
        set: vi.fn(),
        update: vi.fn(),
      };
      await cb(txn);
      return txn;
    }),
    doc: vi.fn((_db, collectionName, id) => ({ collectionName, id })),
    getDoc: vi.fn().mockResolvedValue({ exists: () => false }),
    serverTimestamp: vi.fn(() => "MOCK_TIMESTAMP"),
  };
});

vi.mock("@/shared/services/firestore/subscriptionRepository", () => ({
  subscriptionRepository: {
    list: vi.fn(),
    update: vi.fn(),
  },
}));

vi.mock("@/shared/services/firestore/failureQueueRepository", () => ({
  failureQueueRepository: {
    logFailure: vi.fn().mockResolvedValue("mock-fq-id"),
  },
}));

vi.mock("@/shared/services/firestore/orderRepository", () => ({
  orderRepository: {
    list: vi.fn(),
    getCustomerOrdersInRange: vi.fn(),
    getBySubscriptionId: vi.fn(),
  },
}));

vi.mock("@/shared/services/firestore/paymentRepository", () => ({
  paymentRepository: {
    getByCustomerId: vi.fn().mockResolvedValue([]),
  },
}));

import { billingService } from "../billingService";

describe("billingService.processDailyBilling - Pricing Matrix Snapshot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses pricingMatrixSnapshot when present on subscription", async () => {
    const mockSub = {
      id: "sub1",
      customerId: "cust1",
      planTier: "regular",
      status: "active",
      startDate: "2026-07-01",
      endDate: "2026-07-31",
      quantity: 1,
      pricingMatrixSnapshot: {
        breakfast: 50,
        lunch: 70,
        dinner: 70,
        breakfast_lunch: 110,
        lunch_dinner: 110,
        breakfast_dinner: 110,
        breakfast_lunch_dinner: 160,
      },
    };

    const mockOrders = [
      {
        id: "ord1",
        subscriptionId: "sub1",
        status: "delivered",
        date: "2026-07-15",
        mealType: "lunch",
      },
    ];

    vi.mocked(subscriptionRepository.list).mockResolvedValue([mockSub as any]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue(
      mockOrders as any,
    );

    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockClear();

    await billingService.processSubscriptionEnd(mockSub as any, "2026-08-01");

    // Check what was set in the transaction
    const mockTxn = await vi.mocked(runTransaction).mock.results[0].value;
    expect(mockTxn.set).toHaveBeenCalled();
    const setPayload = mockTxn.set.mock.calls[0][1] as any;
    // Uses snapshot price 70 instead of regular live matrix price 85
    expect(setPayload.totalAmount).toBe(70);
  });

  it("falls back to live static PRICING_MATRIX when pricingMatrixSnapshot is undefined", async () => {
    const mockSub = {
      id: "sub2",
      customerId: "cust2",
      planTier: "regular",
      status: "active",
      startDate: "2026-07-01",
      endDate: "2026-07-31",
      quantity: 1,
    };

    const mockOrders = [
      {
        id: "ord2",
        subscriptionId: "sub2",
        status: "delivered",
        date: "2026-07-15",
        mealType: "lunch",
      },
    ];

    vi.mocked(subscriptionRepository.list).mockResolvedValue([mockSub as any]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue(
      mockOrders as any,
    );

    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockClear();

    await billingService.processSubscriptionEnd(mockSub as any, "2026-08-01");
    const mockTxn = await vi.mocked(runTransaction).mock.results[0].value;
    expect(mockTxn.set).toHaveBeenCalled();
    const setPayload = mockTxn.set.mock.calls[0][1] as any;
    // Uses live price 85
    expect(setPayload.totalAmount).toBe(85);
  });

  it("auto-renews subscription when autoRenew is true", async () => {
    const mockSub = {
      id: "sub3",
      customerId: "cust3",
      planTier: "regular",
      status: "active",
      startDate: "2026-07-01",
      endDate: "2026-07-31",
      quantity: 1,
      autoRenew: true,
      billingCycle: "monthly",
    };

    const mockOrders = [
      {
        id: "ord3",
        subscriptionId: "sub3",
        status: "delivered",
        date: "2026-07-15",
        mealType: "dinner",
      },
    ];

    vi.mocked(subscriptionRepository.list).mockResolvedValue([mockSub as any]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue(
      mockOrders as any,
    );

    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockClear();

    await billingService.processSubscriptionEnd(mockSub as any, "2026-08-01");
    const mockTxn = await vi.mocked(runTransaction).mock.results[0].value;

    // Should update the subscription
    expect(mockTxn.update).toHaveBeenCalled();
    const updatePayload = mockTxn.update.mock.calls[0][1] as any;
    expect(updatePayload.status).toBe("active");
    expect(updatePayload.startDate).toBe("2026-08-01");
    expect(updatePayload.endDate).toBe("2026-08-31");
  });

  it("auto-renews middle-of-month subscription continuously to end of month", async () => {
    const mockSub = {
      id: "sub-mid-month",
      customerId: "cust3",
      planTier: "regular",
      status: "active",
      startDate: "2026-08-15",
      endDate: "2026-09-15",
      quantity: 1,
      autoRenew: true,
      billingCycle: "monthly",
    };

    const mockOrders = [
      {
        id: "ord-mid",
        subscriptionId: "sub-mid-month",
        status: "delivered",
        date: "2026-08-20",
        mealType: "lunch",
      },
    ];

    vi.mocked(subscriptionRepository.list).mockResolvedValue([mockSub as any]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue(
      mockOrders as any,
    );

    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockClear();

    await billingService.processSubscriptionEnd(mockSub as any, "2026-09-16");
    const mockTxn = await vi.mocked(runTransaction).mock.results[0].value;

    expect(mockTxn.update).toHaveBeenCalled();
    const updatePayload = mockTxn.update.mock.calls[0][1] as any;
    expect(updatePayload.status).toBe("active");
    expect(updatePayload.startDate).toBe("2026-09-16");
    expect(updatePayload.endDate).toBe("2026-09-30");
  });

  it("auto-renews subscription ending on 2026-09-20 to 2026-09-21..2026-09-30", async () => {
    const mockSub = {
      id: "sub-mid-20",
      customerId: "cust20",
      planTier: "regular",
      status: "active",
      startDate: "2026-08-21",
      endDate: "2026-09-20",
      quantity: 1,
      autoRenew: true,
      billingCycle: "monthly",
    };
    vi.mocked(subscriptionRepository.list).mockResolvedValue([mockSub as any]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue([]);
    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockClear();

    await billingService.processSubscriptionEnd(mockSub as any, "2026-09-21");
    const mockTxn = await vi.mocked(runTransaction).mock.results[0].value;
    const payload = mockTxn.update.mock.calls[0][1] as any;
    expect(payload.startDate).toBe("2026-09-21");
    expect(payload.endDate).toBe("2026-09-30");
  });

  it("auto-renews month-end subscription 2026-09-30 to full next month 2026-10-01..2026-10-31", async () => {
    const mockSub = {
      id: "sub-end-30",
      customerId: "cust30",
      planTier: "regular",
      status: "active",
      startDate: "2026-09-01",
      endDate: "2026-09-30",
      quantity: 1,
      autoRenew: true,
      billingCycle: "monthly",
    };
    vi.mocked(subscriptionRepository.list).mockResolvedValue([mockSub as any]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue([]);
    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockClear();

    await billingService.processSubscriptionEnd(mockSub as any, "2026-10-01");
    const mockTxn = await vi.mocked(runTransaction).mock.results[0].value;
    const payload = mockTxn.update.mock.calls[0][1] as any;
    expect(payload.startDate).toBe("2026-10-01");
    expect(payload.endDate).toBe("2026-10-31");
  });

  it("auto-renews leap year subscription 2028-02-15 to 2028-02-16..2028-02-29", async () => {
    const mockSub = {
      id: "sub-leap-year",
      customerId: "custLeap",
      planTier: "regular",
      status: "active",
      startDate: "2028-01-16",
      endDate: "2028-02-15",
      quantity: 1,
      autoRenew: true,
      billingCycle: "monthly",
    };
    vi.mocked(subscriptionRepository.list).mockResolvedValue([mockSub as any]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue([]);
    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockClear();

    await billingService.processSubscriptionEnd(mockSub as any, "2028-02-16");
    const mockTxn = await vi.mocked(runTransaction).mock.results[0].value;
    const payload = mockTxn.update.mock.calls[0][1] as any;
    expect(payload.startDate).toBe("2028-02-16");
    expect(payload.endDate).toBe("2028-02-29");
  });

  it("expires subscription when autoRenew is false", async () => {
    const mockSub = {
      id: "sub-no-renew",
      customerId: "cust3",
      planTier: "regular",
      status: "active",
      startDate: "2026-07-01",
      endDate: "2026-07-31",
      quantity: 1,
      autoRenew: false,
      billingCycle: "monthly",
    };

    const mockOrders = [
      {
        id: "ord3",
        subscriptionId: "sub-no-renew",
        status: "delivered",
        date: "2026-07-15",
        mealType: "dinner",
      },
    ];

    vi.mocked(subscriptionRepository.list).mockResolvedValue([mockSub as any]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue(
      mockOrders as any,
    );

    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockClear();

    await billingService.processSubscriptionEnd(mockSub as any, "2026-08-01");
    const mockTxn = await vi.mocked(runTransaction).mock.results[0].value;

    expect(mockTxn.update).toHaveBeenCalled();
    const updatePayload = mockTxn.update.mock.calls[0][1] as any;
    expect(updatePayload.status).toBe("expired");
  });

  it("auto-renews subscription when autoRenew is missing (legacy)", async () => {
    const mockSub = {
      id: "sub-legacy-renew",
      customerId: "cust3",
      planTier: "regular",
      status: "active",
      startDate: "2026-07-01",
      endDate: "2026-07-31",
      quantity: 1,
      // NO autoRenew field
      billingCycle: "monthly",
    };

    const mockOrders = [
      {
        id: "ord3",
        subscriptionId: "sub-legacy-renew",
        status: "delivered",
        date: "2026-07-15",
        mealType: "dinner",
      },
    ];

    vi.mocked(subscriptionRepository.list).mockResolvedValue([mockSub as any]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue(
      mockOrders as any,
    );

    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockClear();

    await billingService.processSubscriptionEnd(mockSub as any, "2026-08-01");
    const mockTxn = await vi.mocked(runTransaction).mock.results[0].value;

    expect(mockTxn.update).toHaveBeenCalled();
    const updatePayload = mockTxn.update.mock.calls[0][1] as any;
    expect(updatePayload.status).toBe("active");
    expect(updatePayload.startDate).toBeDefined();
    expect(updatePayload.endDate).toBeDefined();
  });

  it("legacy customer - full bundle", async () => {
    const mockSub = {
      id: "sub4",
      customerId: "cust4",
      planTier: "basic",
      status: "active",
      startDate: "2026-07-01",
      endDate: "2026-07-31",
      quantity: 1,
      pricePerDaySnapshot: 150,
      mealPreferences: [
        { mealType: "breakfast" },
        { mealType: "lunch" },
        { mealType: "dinner" },
      ],
    };

    const mockOrders = [
      {
        id: "ord4_1",
        subscriptionId: "sub4",
        status: "delivered",
        date: "2026-07-15",
        mealType: "breakfast",
      },
      {
        id: "ord4_2",
        subscriptionId: "sub4",
        status: "delivered",
        date: "2026-07-15",
        mealType: "lunch",
      },
      {
        id: "ord4_3",
        subscriptionId: "sub4",
        status: "delivered",
        date: "2026-07-15",
        mealType: "dinner",
      },
    ];

    vi.mocked(subscriptionRepository.list).mockResolvedValue([mockSub as any]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue(
      mockOrders as any,
    );

    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockClear();

    await billingService.processSubscriptionEnd(mockSub as any, "2026-08-01");
    const mockTxn = await vi.mocked(runTransaction).mock.results[0].value;
    expect(mockTxn.set).toHaveBeenCalled();
    const setPayload = mockTxn.set.mock.calls[0][1] as any;
    // Uses pricePerDaySnapshot 150 instead of LIVE_PRICING_MATRIX.basic.breakfast_lunch_dinner 159
    expect(setPayload.totalAmount).toBe(150);
  });

  it("legacy customer - cancelled meal", async () => {
    const mockSub = {
      id: "sub5",
      customerId: "cust5",
      planTier: "basic",
      status: "active",
      startDate: "2026-07-01",
      endDate: "2026-07-31",
      quantity: 1,
      pricePerDaySnapshot: 150,
      mealPreferences: [
        { mealType: "breakfast" },
        { mealType: "lunch" },
        { mealType: "dinner" },
      ],
    };

    const mockOrders = [
      {
        id: "ord5_1",
        subscriptionId: "sub5",
        status: "delivered",
        date: "2026-07-15",
        mealType: "breakfast",
      },
      {
        id: "ord5_2",
        subscriptionId: "sub5",
        status: "delivered",
        date: "2026-07-15",
        mealType: "lunch",
      },
      // Dinner cancelled
    ];

    vi.mocked(subscriptionRepository.list).mockResolvedValue([mockSub as any]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue(
      mockOrders as any,
    );

    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockClear();

    await billingService.processSubscriptionEnd(mockSub as any, "2026-08-01");
    const mockTxn = await vi.mocked(runTransaction).mock.results[0].value;
    expect(mockTxn.set).toHaveBeenCalled();
    const setPayload = mockTxn.set.mock.calls[0][1] as any;
    // Uses LIVE_PRICING_MATRIX.basic.breakfast_lunch 115 because a meal was cancelled
    expect(setPayload.totalAmount).toBe(115);
  });

  it("fetches orders via getBySubscriptionId when available", async () => {
    const mockSub = {
      id: "sub-by-id",
      customerId: "cust-sub",
      planTier: "basic",
      status: "active",
      startDate: "2026-07-01",
      endDate: "2026-07-31",
      quantity: 1,
      pricingMatrixSnapshot: {
        breakfast: 60,
      },
    };

    const mockOrders = [
      {
        id: "ord-sub-1",
        subscriptionId: "sub-by-id",
        status: "delivered",
        date: "2026-07-10",
        mealType: "breakfast",
      },
    ];

    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValue(
      mockOrders as any,
    );
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue([]);

    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockClear();

    await billingService.processSubscriptionEnd(mockSub as any, "2026-08-01");
    expect(orderRepository.getBySubscriptionId).toHaveBeenCalledWith("sub-by-id");
    // Should NOT have needed to call getCustomerOrdersInRange
    expect(orderRepository.getCustomerOrdersInRange).not.toHaveBeenCalled();

    const mockTxn = await vi.mocked(runTransaction).mock.results[0].value;
    expect(mockTxn.set).toHaveBeenCalled();
    const setPayload = mockTxn.set.mock.calls[0][1] as any;
    expect(setPayload.totalAmount).toBe(60);
  });

  it("quarantines failures to failureQueueRepository without halting processing", async () => {
    const { failureQueueRepository } = await import(
      "@/shared/services/firestore/failureQueueRepository"
    );
    vi.mocked(failureQueueRepository.logFailure).mockClear();

    const badSub = {
      id: "bad-sub",
      customerId: "cust-bad",
      planTier: "basic",
      status: "active",
      startDate: "2026-07-01",
      endDate: "2026-07-31",
    };

    vi.mocked(subscriptionRepository.list).mockResolvedValue([badSub as any]);
    vi.mocked(orderRepository.getBySubscriptionId).mockRejectedValue(
      new Error("Firestore query failed"),
    );
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockRejectedValue(
      new Error("Firestore query failed"),
    );

    const res = await billingService.processDailyBilling("2026-08-01");

    expect(res.errors).toBe(1);
    expect(res.quarantined).toBe(1);
    expect(res.success).toBe(true); // Quarantined errors do not fail the overall batch
    expect(failureQueueRepository.logFailure).toHaveBeenCalledWith(
      "cust-bad",
      "bad-sub",
      "billing",
      "2026-08-01",
      expect.stringContaining("Firestore query failed"),
      expect.anything(),
    );
  });

  it("recovers and bills recently expired subscriptions that were unbilled", async () => {
    const expiredSub = {
      id: "expired-sub-1",
      customerId: "cust-exp",
      planTier: "basic",
      status: "expired",
      startDate: "2026-07-01",
      endDate: "2026-07-31",
      quantity: 1,
      pricingMatrixSnapshot: {
        lunch: 65,
      },
    };

    vi.mocked(subscriptionRepository.list).mockResolvedValue([expiredSub as any]);
    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValue([
      {
        id: "ord-exp-1",
        subscriptionId: "expired-sub-1",
        status: "delivered",
        date: "2026-07-15",
        mealType: "lunch",
      } as any,
    ]);

    const { getDoc } = await import("firebase/firestore");
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as any);

    const res = await billingService.processDailyBilling("2026-08-01");

    expect(res.processed).toBe(1);
    expect(res.errors).toBe(0);
    expect(res.success).toBe(true);
  });

  it("bills mid-cycle cancellations up to today rather than original endDate", async () => {
    const cancelledSub = {
      id: "cancel-sub-1",
      customerId: "cust-cancel",
      planTier: "basic",
      status: "cancelled",
      startDate: "2026-07-01",
      endDate: "2026-07-31",
      cancellationDate: "2026-07-15",
      quantity: 1,
      pricingMatrixSnapshot: {
        lunch: 65,
      },
    };

    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValue([
      {
        id: "ord-c-1",
        subscriptionId: "cancel-sub-1",
        status: "delivered",
        date: "2026-07-10",
        mealType: "lunch",
      } as any,
    ]);

    const { doc, getDoc } = await import("firebase/firestore");
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as any);

    await billingService.processSubscriptionEnd(
      cancelledSub as any,
      "2026-07-15",
      "cancelled",
    );

    // Verify doc ref was constructed with inv_cancel-sub-1_2026-07-15
    expect(doc).toHaveBeenCalledWith(
      expect.anything(),
      "invoices",
      "inv_cancel-sub-1_2026-07-15",
    );
  });

  it("handles auto-renew safely when endDate is undefined or missing", async () => {
    const subNoEnd = {
      id: "sub-no-end",
      customerId: "cust-1",
      planTier: "basic",
      status: "active",
      startDate: "2026-07-01",
      // endDate is undefined
      billingCycle: "monthly",
      autoRenew: true,
      quantity: 1,
      pricingMatrixSnapshot: { lunch: 65 },
    };

    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValue([]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue([]);
    const { getDoc } = await import("firebase/firestore");
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as any);

    // Should not throw TypeError: Cannot read properties of undefined (reading 'split')
    await expect(
      billingService.processSubscriptionEnd(subNoEnd as any, "2026-08-01"),
    ).resolves.not.toThrow();
  });

  it("excludes add-on orders already billed on a non-voided inv_addon_* invoice while billing voided add-ons and standard meals", async () => {
    const sub = {
      id: "sub-addon-guard",
      customerId: "cust-ag",
      planTier: "regular",
      status: "active",
      startDate: "2026-08-01",
      endDate: "2026-08-31",
      billingCycle: "monthly",
      autoRenew: true,
      quantity: 1,
      pricingMatrixSnapshot: { lunch: 85 },
    } as any;

    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValue([
      {
        id: "ord-meal-1",
        subscriptionId: "sub-addon-guard",
        date: "2026-08-10",
        mealType: "lunch",
        mealQuantity: 2,
        status: "delivered",
        isAddon: false,
        price: 85,
      },
      {
        id: "ord-addon-billed",
        subscriptionId: "sub-addon-guard",
        date: "2026-08-10",
        mealType: "lunch",
        status: "delivered",
        isAddon: true,
        price: 40,
        invoiceId: "inv_addon_sub-addon-guard_2026-08-31",
      },
      {
        id: "ord-addon-void",
        subscriptionId: "sub-addon-guard",
        date: "2026-08-11",
        mealType: "lunch",
        status: "delivered",
        isAddon: true,
        price: 35,
        invoiceId: "inv_addon_voided_1",
      },
    ] as any);

    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockImplementationOnce(async (_db, cb) => {
      const txn = {
        get: vi.fn(async (ref: any) => {
          if (ref?.id === "inv_addon_sub-addon-guard_2026-08-31") {
            return { exists: () => true, data: () => ({ status: "issued" }) } as any;
          }
          if (ref?.id === "inv_addon_voided_1") {
            return { exists: () => true, data: () => ({ status: "void" }) } as any;
          }
          return { exists: () => false } as any;
        }),
        set: vi.fn(),
        update: vi.fn(),
      };
      await cb(txn as any);
      return txn as any;
    });

    await billingService.processSubscriptionEnd(sub, "2026-09-01");

    const txn = await vi.mocked(runTransaction).mock.results[0].value;
    expect(txn.set).toHaveBeenCalled();
    const invPayload = txn.set.mock.calls[0][1] as any;
    // Standard meal with order.mealQuantity=2 -> 85 * 2 = 170; billed add-on (40) excluded; voided-invoice add-on (35) included => 205
    expect(invPayload.totalAmount).toBe(205);
    expect(invPayload.updatedAt).toBe("MOCK_TIMESTAMP");
  });

  it("matches payments by paymentDate window for mid-month monthly cycles spanning two calendar months", async () => {
    const { paymentRepository } = await import("@/shared/services/firestore/paymentRepository");
    const sub = {
      id: "sub-mid-cycle",
      customerId: "cust-mc",
      planTier: "regular",
      status: "active",
      startDate: "2026-08-15",
      endDate: "2026-09-15",
      billingCycle: "monthly",
      autoRenew: true,
      quantity: 1,
      pricingMatrixSnapshot: { lunch: 100 },
    } as any;

    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValue([
      {
        id: "ord-mc-1",
        subscriptionId: "sub-mid-cycle",
        date: "2026-09-01",
        mealType: "lunch",
        status: "delivered",
      },
    ] as any);
    vi.mocked(paymentRepository.getByCustomerId).mockResolvedValue([
      {
        id: "pay-mc-sep",
        subscriptionId: "sub-mid-cycle",
        status: "verified",
        purpose: "usage",
        amount: 100,
        paymentDate: "2026-09-02",
        billingMonth: "2026-09",
      } as any,
    ]);

    const { getDoc, runTransaction } = await import("firebase/firestore");
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as any);
    vi.mocked(runTransaction).mockClear();

    await billingService.processSubscriptionEnd(sub, "2026-09-16");

    const txn = await vi.mocked(runTransaction).mock.results[0].value;
    const invPayload = txn.set.mock.calls[0][1] as any;
    expect(invPayload.collectedAmount).toBe(100);
    expect(invPayload.status).toBe("paid");
  });

  it("bills unequal lunch (qty 2) and dinner (qty 1) identically regardless of order array ordering", async () => {
    const sub = {
      id: "sub-unequal-qty",
      customerId: "cust-uq",
      planTier: "regular",
      status: "active",
      startDate: "2026-09-01",
      endDate: "2026-09-10",
      billingCycle: "monthly",
      autoRenew: false,
      quantity: 1,
      pricingMatrixSnapshot: { lunch: 80, dinner: 70, lunch_dinner: 140 },
    } as any;

    const { getDoc, runTransaction } = await import("firebase/firestore");
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as any);

    // Order A: lunch (2) first, dinner (1) second => 140*1 + 80*1 = 220
    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValueOnce([
      { id: "o-l", subscriptionId: "sub-unequal-qty", date: "2026-09-05", mealType: "lunch", mealQuantity: 2, status: "delivered", isAddon: false },
      { id: "o-d", subscriptionId: "sub-unequal-qty", date: "2026-09-05", mealType: "dinner", mealQuantity: 1, status: "delivered", isAddon: false },
    ] as any);
    vi.mocked(runTransaction).mockClear();
    await billingService.processSubscriptionEnd(sub, "2026-09-11");
    const txnA = await vi.mocked(runTransaction).mock.results[0].value;
    expect((txnA.set.mock.calls[0][1] as any).totalAmount).toBe(220);

    // Order B: dinner (1) first, lunch (2) second => still 220
    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValueOnce([
      { id: "o-d", subscriptionId: "sub-unequal-qty", date: "2026-09-05", mealType: "dinner", mealQuantity: 1, status: "delivered", isAddon: false },
      { id: "o-l", subscriptionId: "sub-unequal-qty", date: "2026-09-05", mealType: "lunch", mealQuantity: 2, status: "delivered", isAddon: false },
    ] as any);
    vi.mocked(runTransaction).mockClear();
    await billingService.processSubscriptionEnd(sub, "2026-09-11");
    const txnB = await vi.mocked(runTransaction).mock.results[0].value;
    expect((txnB.set.mock.calls[0][1] as any).totalAmount).toBe(220);
  });

  it("propagates separate-invoice lookup errors so billing retries instead of double-billing", async () => {
    const sub = {
      id: "sub-sep-err",
      customerId: "cust-se",
      planTier: "regular",
      status: "active",
      startDate: "2026-09-01",
      endDate: "2026-09-10",
      billingCycle: "monthly",
      autoRenew: false,
      quantity: 1,
      pricingMatrixSnapshot: { lunch: 80 },
    } as any;

    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValueOnce([
      { id: "ord-addon-1", subscriptionId: "sub-sep-err", date: "2026-09-03", mealType: "lunch", status: "delivered", isAddon: true, invoiceId: "inv_addon_1", price: 50 },
    ] as any);

    const { runTransaction } = await import("firebase/firestore");
    vi.mocked(runTransaction).mockImplementationOnce(async (_db, cb) => {
      const txn = {
        get: vi.fn(async (ref: any) => {
          if (ref?.id === "inv_addon_1") {
            throw new Error("Transient network error");
          }
          return { exists: () => false } as any;
        }),
        set: vi.fn(),
        update: vi.fn(),
      };
      await cb(txn as any);
      return txn as any;
    });

    await expect(
      billingService.processSubscriptionEnd(sub, "2026-09-11"),
    ).rejects.toThrow("Transient network error");
  });

  it("R5.1: reads separate add-on invoices inside runTransaction so concurrent voiding on retry updates invoice total", async () => {
    const sub = {
      id: "sub-sep-retry",
      customerId: "cust-sr",
      planTier: "regular",
      status: "active",
      startDate: "2026-09-01",
      endDate: "2026-09-10",
      billingCycle: "monthly",
      autoRenew: false,
      quantity: 1,
      pricingMatrixSnapshot: { lunch: 80 },
    } as any;

    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValueOnce([
      {
        id: "ord-addon-retry",
        subscriptionId: "sub-sep-retry",
        date: "2026-09-03",
        mealType: "lunch",
        status: "delivered",
        isAddon: true,
        invoiceId: "inv_addon_concurrent",
        price: 50,
      },
    ] as any);

    const { getDoc, runTransaction } = await import("firebase/firestore");
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as any);

    let attempt = 0;
    let finalPayload: any = null;
    vi.mocked(runTransaction).mockImplementationOnce(async (_db, cb) => {
      attempt++;
      // Attempt 1 sees issued; Attempt 2 (after concurrent void retry) sees void
      const txn1 = {
        get: vi.fn(async (ref: any) => {
          if (ref?.id === "inv_addon_concurrent") {
            return { exists: () => true, data: () => ({ status: "issued" }) } as any;
          }
          return { exists: () => false } as any;
        }),
        set: vi.fn((ref: any, data: any) => {
          if (ref?.collectionName === "invoices") {
            finalPayload = data;
          }
        }),
        update: vi.fn(),
      };
      await cb(txn1 as any);

      attempt++;
      const txn2 = {
        get: vi.fn(async (ref: any) => {
          if (ref?.id === "inv_addon_concurrent") {
            return { exists: () => true, data: () => ({ status: "void" }) } as any;
          }
          return { exists: () => false } as any;
        }),
        set: vi.fn((ref: any, data: any) => {
          if (ref?.collectionName === "invoices") {
            finalPayload = data;
          }
        }),
        update: vi.fn(),
      };
      await cb(txn2 as any);
      return txn2 as any;
    });

    await billingService.processSubscriptionEnd(sub, "2026-09-11");

    expect(attempt).toBe(2);
    expect(finalPayload.totalAmount).toBe(50);
  });

  it("R5.2: does not attribute an unlinked payment without paymentDate to both a spanning cycle and the next cycle", async () => {
    const { paymentRepository } = await import("@/shared/services/firestore/paymentRepository");
    const { getDoc, runTransaction } = await import("firebase/firestore");
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as any);

    const spanningSub = {
      id: "sub-span",
      customerId: "cust-span",
      planTier: "regular",
      status: "active",
      startDate: "2026-08-15",
      endDate: "2026-09-15",
      billingCycle: "monthly",
      autoRenew: true,
      quantity: 1,
      pricingMatrixSnapshot: { lunch: 100 },
    } as any;

    const payment = {
      id: "pay-sep-no-date",
      subscriptionId: "sub-span",
      customerId: "cust-span",
      status: "verified",
      purpose: "usage",
      amount: 100,
      billingMonth: "2026-09",
    } as any;

    vi.mocked(paymentRepository.getByCustomerId).mockResolvedValue([payment]);

    // Cycle 1: 2026-08-15..2026-09-15 (cycleBillingMonth = 2026-08)
    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValueOnce([
      {
        id: "ord-c1",
        subscriptionId: "sub-span",
        date: "2026-09-01",
        mealType: "lunch",
        status: "delivered",
      },
    ] as any);
    vi.mocked(runTransaction).mockClear();
    await billingService.processSubscriptionEnd(spanningSub, "2026-09-16");
    const txn1 = await vi.mocked(runTransaction).mock.results[0].value;
    const inv1 = txn1.set.mock.calls[0][1] as any;
    expect(inv1.collectedAmount).toBe(0);
    expect(inv1.status).toBe("issued");

    // Cycle 2: 2026-09-16..2026-09-30 (cycleBillingMonth = 2026-09)
    const nextSub = {
      ...spanningSub,
      startDate: "2026-09-16",
      endDate: "2026-09-30",
      lastBilledDate: "2026-09-15",
    };
    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValueOnce([
      {
        id: "ord-c2",
        subscriptionId: "sub-span",
        date: "2026-09-20",
        mealType: "lunch",
        status: "delivered",
      },
    ] as any);
    vi.mocked(runTransaction).mockClear();
    await billingService.processSubscriptionEnd(nextSub, "2026-10-01");
    const txn2 = await vi.mocked(runTransaction).mock.results[0].value;
    const inv2 = txn2.set.mock.calls[0][1] as any;
    expect(inv2.collectedAmount).toBe(100);
    expect(inv2.status).toBe("paid");
  });

  it("R5.2: does not double-credit unlinked payment with both paymentDate and billingMonth across spanning cycle and same-month follow-up cycle", async () => {
    const { paymentRepository } = await import(
      "@/shared/services/firestore/paymentRepository"
    );
    const { getDoc, runTransaction } = await import("firebase/firestore");

    const store = new Map<string, any>();
    store.set("payments/pay-both-meta", {
      id: "pay-both-meta",
      subscriptionId: "sub-span-meta",
      customerId: "cust-span-meta",
      status: "verified",
      purpose: "usage",
      amount: 100,
      paymentDate: "2026-09-02",
      billingMonth: "2026-09",
      invoiceId: null,
    });

    vi.mocked(getDoc).mockImplementation(async (ref: any) => {
      const key = `${ref?.collectionName}/${ref?.id}`;
      const data = store.get(key);
      return {
        exists: () => Boolean(data),
        data: () => (data ? { ...data } : undefined),
      } as any;
    });

    vi.mocked(runTransaction).mockImplementation(async (_db, cb) => {
      const txn = {
        get: vi.fn(async (ref: any) => {
          const key = `${ref?.collectionName}/${ref?.id}`;
          const data = store.get(key);
          return {
            exists: () => Boolean(data),
            data: () => (data ? { ...data } : undefined),
          } as any;
        }),
        set: vi.fn((ref: any, data: any) => {
          store.set(`${ref?.collectionName}/${ref?.id}`, data);
        }),
        update: vi.fn((ref: any, data: any) => {
          const key = `${ref?.collectionName}/${ref?.id}`;
          store.set(key, { ...(store.get(key) || {}), ...data });
        }),
      };
      await cb(txn as any);
      return txn as any;
    });

    const spanningSub = {
      id: "sub-span-meta",
      customerId: "cust-span-meta",
      planTier: "regular",
      status: "active",
      startDate: "2026-08-15",
      endDate: "2026-09-15",
      billingCycle: "monthly",
      autoRenew: true,
      quantity: 1,
      pricingMatrixSnapshot: { lunch: 100 },
    } as any;

    vi.mocked(paymentRepository.getByCustomerId).mockImplementation(async () => [
      { ...store.get("payments/pay-both-meta") },
    ]);

    // Cycle 1: 2026-08-15..2026-09-15 (paymentDate 2026-09-02 falls inside Cycle 1)
    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValueOnce([
      {
        id: "ord-span-1",
        subscriptionId: "sub-span-meta",
        date: "2026-09-01",
        mealType: "lunch",
        status: "delivered",
      },
    ] as any);
    await billingService.processSubscriptionEnd(spanningSub, "2026-09-16");

    const inv1 = store.get("invoices/inv_sub-span-meta_2026-09-15");
    expect(inv1.collectedAmount).toBe(100);
    expect(inv1.status).toBe("paid");
    // Payment record is atomically stamped with Cycle 1's invoiceId
    expect(store.get("payments/pay-both-meta").invoiceId).toBe(
      "inv_sub-span-meta_2026-09-15",
    );

    // Cycle 2: 2026-09-16..2026-09-30 (even if paymentRepository still returns invoiceId: null, attribution rule also excludes it)
    vi.mocked(paymentRepository.getByCustomerId).mockResolvedValueOnce([
      {
        id: "pay-both-meta",
        subscriptionId: "sub-span-meta",
        customerId: "cust-span-meta",
        status: "verified",
        purpose: "usage",
        amount: 100,
        paymentDate: "2026-09-02",
        billingMonth: "2026-09",
        invoiceId: null,
      } as any,
    ]);
    const nextSub = {
      ...spanningSub,
      startDate: "2026-09-16",
      endDate: "2026-09-30",
      lastBilledDate: "2026-09-15",
      lastInvoiceId: "inv_sub-span-meta_2026-09-15",
    };
    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValueOnce([
      {
        id: "ord-span-2",
        subscriptionId: "sub-span-meta",
        date: "2026-09-20",
        mealType: "lunch",
        status: "delivered",
      },
    ] as any);
    await billingService.processSubscriptionEnd(nextSub, "2026-10-01");

    const inv2 = store.get("invoices/inv_sub-span-meta_2026-09-30");
    expect(inv2.collectedAmount).toBe(0);
    expect(inv2.status).toBe("issued");
    expect(inv1.collectedAmount + inv2.collectedAmount).toBe(100);
  });

  it("R5.5/R5.14: reconcileCancelledOrdersForIssuedInvoices adjusts issued/overdue/paid regular invoices idempotently and skips inv_addon_* and void", async () => {
    const { accountsRepository } = await import(
      "@/shared/services/firestore/accountsRepository"
    );
    const { getDoc, runTransaction } = await import("firebase/firestore");

    const docs: Record<string, any> = {
      "invoices/inv_sub-rec_2026-10-31": {
        id: "inv_sub-rec_2026-10-31",
        invoiceNumber: "INV-REC-1",
        customerId: "cust-rec",
        subscriptionId: "sub-rec",
        lineItems: [
          { description: "Regular Plan", quantity: 1, unitPrice: 1000, amount: 1000 },
        ],
        subtotal: 1000,
        totalAmount: 1000,
        paidAmount: 0,
        collectedAmount: 0,
        status: "issued",
        billingPeriodStart: "2026-10-01",
        billingPeriodEnd: "2026-10-31",
      },
      "invoices/inv_addon_sub-rec_2026-10-31": {
        id: "inv_addon_sub-rec_2026-10-31",
        customerId: "cust-rec",
        subscriptionId: "sub-rec",
        lineItems: [{ description: "Addon", quantity: 1, unitPrice: 50, amount: 50 }],
        subtotal: 50,
        totalAmount: 50,
        status: "issued",
        billingPeriodStart: "2026-10-01",
        billingPeriodEnd: "2026-10-31",
      },
      "invoices/inv_void_1": {
        id: "inv_void_1",
        customerId: "cust-rec",
        subscriptionId: "sub-rec",
        lineItems: [],
        subtotal: 500,
        totalAmount: 500,
        status: "void",
        billingPeriodStart: "2026-10-01",
        billingPeriodEnd: "2026-10-31",
      },
    };

    const getAllSpy = vi
      .spyOn(accountsRepository, "getAllInvoices")
      .mockImplementation(async () => Object.values(docs));

    vi.mocked(subscriptionRepository as any).getById = vi.fn().mockResolvedValue({
      id: "sub-rec",
      customerId: "cust-rec",
      planTier: "regular",
      quantity: 1,
    });

    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValue([
      {
        id: "ord_cancel_1",
        subscriptionId: "sub-rec",
        customerId: "cust-rec",
        date: "2026-10-12",
        mealType: "lunch",
        status: "cancelled",
        isAddon: false,
        price: 100,
      },
      {
        id: "ord_addon_cancel",
        subscriptionId: "sub-rec",
        customerId: "cust-rec",
        date: "2026-10-12",
        mealType: "lunch",
        status: "cancelled",
        isAddon: true,
        price: 50,
      },
    ] as any);

    vi.mocked(getDoc).mockImplementation(async (ref: any) => {
      const key = `invoices/${ref?.id}`;
      return {
        exists: () => Boolean(docs[key]),
        data: () => docs[key],
      } as any;
    });

    vi.mocked(runTransaction).mockImplementation(async (_db, cb) => {
      const txn = {
        get: vi.fn(async (ref: any) => {
          const key = `invoices/${ref?.id}`;
          return {
            exists: () => Boolean(docs[key]),
            data: () => docs[key],
          } as any;
        }),
        set: vi.fn((ref: any, data: any) => {
          docs[`invoices/${ref?.id}`] = data;
        }),
        update: vi.fn((ref: any, data: any) => {
          const key = `invoices/${ref?.id}`;
          docs[key] = { ...docs[key], ...data };
        }),
      };
      await cb(txn as any);
      return txn as any;
    });

    const first = await billingService.reconcileCancelledOrdersForIssuedInvoices();
    expect(first.invoicesChecked).toBe(1);
    expect(first.invoicesAdjusted).toBe(1);
    expect(first.totalDeducted).toBe(100);
    expect(docs["invoices/inv_sub-rec_2026-10-31"].totalAmount).toBe(900);
    expect(docs["invoices/inv_addon_sub-rec_2026-10-31"].totalAmount).toBe(50);
    expect(docs["invoices/inv_void_1"].totalAmount).toBe(500);

    // Second call must be idempotent
    const second = await billingService.reconcileCancelledOrdersForIssuedInvoices();
    expect(second.invoicesAdjusted).toBe(0);
    expect(second.totalDeducted).toBe(0);
    expect(docs["invoices/inv_sub-rec_2026-10-31"].totalAmount).toBe(900);
    getAllSpy.mockRestore();
  });
});

describe("billingService hardening regressions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses live subscription snapshot inside runTransaction instead of stale pre-transaction autoRenew", async () => {
    const { runTransaction, getDoc } = await import("firebase/firestore");
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as any);
    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValue([]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue([]);

    let updatedSubPayload: any = null;
    vi.mocked(runTransaction).mockImplementation(async (_db, cb) => {
      const txn = {
        get: vi.fn(async (ref: any) => {
          if (ref?.collectionName === "subscriptions") {
            return {
              exists: () => true,
              id: "sub-live-1",
              data: () => ({
                id: "sub-live-1",
                customerId: "cust-1",
                planTier: "regular",
                billingCycle: "monthly",
                status: "active",
                autoRenew: false, // flipped concurrently after initial read
                startDate: "2026-08-01",
                endDate: "2026-08-31",
                quantity: 1,
              }),
            } as any;
          }
          return { exists: () => false } as any;
        }),
        set: vi.fn(),
        update: vi.fn((ref: any, data: any) => {
          if (ref?.collectionName === "subscriptions") {
            updatedSubPayload = data;
          }
        }),
      };
      await cb(txn as any);
      return txn as any;
    });

    const staleSub = {
      id: "sub-live-1",
      customerId: "cust-1",
      planTier: "regular",
      billingCycle: "monthly",
      status: "active",
      autoRenew: true, // stale
      startDate: "2026-08-01",
      endDate: "2026-08-31",
      quantity: 1,
    } as any;

    await billingService.processSubscriptionEnd(staleSub, "2026-09-01", "expired");
    expect(updatedSubPayload?.status).toBe("expired");
  });

  it("creates a versioned _v2 replacement invoice when the base cycle invoice is voided", async () => {
    const { runTransaction, getDoc } = await import("firebase/firestore");
    vi.mocked(getDoc).mockImplementation(async (ref: any) => {
      if (ref?.id === "inv_sub-void-1_2026-08-31") {
        return {
          exists: () => true,
          data: () => ({ id: ref.id, status: "void" }),
        } as any;
      }
      return { exists: () => false } as any;
    });
    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValue([]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue([]);

    let createdInvoiceId: string | null = null;
    vi.mocked(runTransaction).mockImplementation(async (_db, cb) => {
      const txn = {
        get: vi.fn().mockResolvedValue({ exists: () => false }),
        set: vi.fn((ref: any, data: any) => {
          if (ref?.collectionName === "invoices") {
            createdInvoiceId = data.id;
          }
        }),
        update: vi.fn(),
      };
      await cb(txn as any);
      return txn as any;
    });

    const sub = {
      id: "sub-void-1",
      customerId: "cust-1",
      planTier: "regular",
      billingCycle: "monthly",
      status: "active",
      autoRenew: false,
      startDate: "2026-08-01",
      endDate: "2026-08-31",
      quantity: 1,
    } as any;

    await billingService.processSubscriptionEnd(sub, "2026-09-01", "expired");
    expect(createdInvoiceId).toBe("inv_sub-void-1_2026-08-31_v2");
  });

  it("preserves paise precision without IEEE-754 floating-point drift", async () => {
    const { runTransaction, getDoc } = await import("firebase/firestore");
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as any);
    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValue([
      {
        id: "ord-fp-1",
        subscriptionId: "sub-fp-1",
        customerId: "cust-1",
        status: "delivered",
        date: "2026-08-10",
        mealType: "lunch",
        isAddon: true,
        price: 0.1,
      } as any,
      {
        id: "ord-fp-2",
        subscriptionId: "sub-fp-1",
        customerId: "cust-1",
        status: "delivered",
        date: "2026-08-10",
        mealType: "dinner",
        isAddon: true,
        price: 0.2,
      } as any,
    ]);

    let createdInvoice: any = null;
    vi.mocked(runTransaction).mockImplementation(async (_db, cb) => {
      const txn = {
        get: vi.fn().mockResolvedValue({ exists: () => false }),
        set: vi.fn((ref: any, data: any) => {
          if (ref?.collectionName === "invoices") {
            createdInvoice = data;
          }
        }),
        update: vi.fn(),
      };
      await cb(txn as any);
      return txn as any;
    });

    const sub = {
      id: "sub-fp-1",
      customerId: "cust-1",
      planTier: "regular",
      billingCycle: "monthly",
      status: "active",
      autoRenew: false,
      startDate: "2026-08-01",
      endDate: "2026-08-31",
      quantity: 1,
    } as any;

    await billingService.processSubscriptionEnd(sub, "2026-09-01", "expired");
    expect(createdInvoice.totalAmount).toBe(0.3);
    expect(createdInvoice.subtotal).toBe(0.3);
  });

  it("skips configured holidays alongside Sundays during weekly renewal", async () => {
    const { runTransaction, getDoc } = await import("firebase/firestore");
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as any);
    vi.mocked(orderRepository.getBySubscriptionId).mockResolvedValue([]);
    vi.mocked(orderRepository.getCustomerOrdersInRange).mockResolvedValue([]);

    let updatedSub: any = null;
    vi.mocked(runTransaction).mockImplementation(async (_db, cb) => {
      const txn = {
        get: vi.fn().mockResolvedValue({ exists: () => false }),
        set: vi.fn(),
        update: vi.fn((ref: any, data: any) => {
          if (ref?.collectionName === "subscriptions") {
            updatedSub = data;
          }
        }),
      };
      await cb(txn as any);
      return txn as any;
    });

    // 2026-09-05 is Saturday. 2026-09-06 is Sunday (skipped). 2026-09-07 is Monday (holiday -> skipped).
    // So nextStart should be Tuesday 2026-09-08, and 7 delivery days later (skipping Sun 2026-09-13) is 2026-09-15.
    const sub = {
      id: "sub-wk-hol",
      customerId: "cust-1",
      planTier: "regular",
      billingCycle: "weekly",
      status: "active",
      autoRenew: true,
      startDate: "2026-08-29",
      endDate: "2026-09-05",
      quantity: 1,
    } as any;

    await billingService.processSubscriptionEnd(
      sub,
      "2026-09-06",
      "expired",
      new Set(["2026-09-07"]),
    );
    expect(updatedSub.startDate).toBe("2026-09-08");
    expect(updatedSub.endDate).toBe("2026-09-15");
  });

  it("skips reconciliation when subscriptionRepository.getById returns null instead of fabricating a subscription", async () => {
    const { accountsRepository } = await import(
      "@/shared/services/firestore/accountsRepository"
    );
    const getAllSpy = vi
      .spyOn(accountsRepository, "getAllInvoices")
      .mockResolvedValue([
        {
          id: "inv_missing_sub_1",
          customerId: "cust-1",
          subscriptionId: "sub-missing",
          status: "issued",
          totalAmount: 500,
          subtotal: 500,
          billingPeriodStart: "2026-10-01",
          billingPeriodEnd: "2026-10-31",
          lineItems: [],
        } as any,
      ]);

    (subscriptionRepository as any).getById = vi.fn().mockResolvedValue(null);

    const res = await billingService.reconcileCancelledOrdersForIssuedInvoices();
    expect(res.invoicesChecked).toBe(1);
    expect(res.invoicesAdjusted).toBe(0);
    expect(res.totalDeducted).toBe(0);
    getAllSpy.mockRestore();
  });
});


