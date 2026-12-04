import { describe, it, expect, vi, beforeEach } from "vitest";
import { useAdminDashboardMetrics } from "../useAdminDashboardMetrics";
import { getCountFromServer, onSnapshot } from "firebase/firestore";

vi.mock("react", () => ({
  useEffect: vi.fn((cb) => {
    cb();
  }),
  useMemo: vi.fn((cb) => cb()),
}));

vi.mock("@tanstack/react-query", () => {
  let queryData: any = {};
  return {
    useQueryClient: vi.fn(() => ({
      setQueryData: vi.fn((_key, updateFn) => {
        if (typeof updateFn === "function") {
          queryData = updateFn(queryData);
        } else {
          queryData = updateFn;
        }
      }),
    })),
    useQuery: vi.fn((options: any) => {
      if (options.queryFn) {
        options.queryFn();
      }
      return {
        get data() {
          return queryData;
        },
        isLoading: false,
      };
    }),
  };
});

vi.mock("firebase/firestore", () => {
  return {
    collection: vi.fn(),
    where: vi.fn(),
    query: vi.fn(),
    orderBy: vi.fn(),
    getCountFromServer: vi.fn().mockResolvedValue({
      data: () => ({ count: 3 }),
    }),
    onSnapshot: vi.fn((_q, cb) => {
      cb({
        size: 1,
        forEach: (fn: any) => {
          fn({
            data: () => ({
              status: "delivered",
              kitchenStatus: "ready_for_pickup",
              price: 150,
              outForDeliveryAt: { toMillis: () => 1000 },
              deliveredAt: { toMillis: () => 61000 },
            }),
          });
        },
        docs: [{ data: () => ({ id: "genRun1" }) }],
      });
      return vi.fn();
    }),
    Timestamp: {
      fromDate: vi.fn(() => "MOCK_TIMESTAMP"),
    },
  };
});

vi.mock("@/shared/services/business/pricingService", () => ({
  pricingService: {
    resolveSyncBasePricing: vi.fn(() => ({
      breakfast: 60,
      lunch: 85,
      dinner: 85,
      breakfast_lunch: 140,
      lunch_dinner: 140,
      breakfast_dinner: 140,
      breakfast_lunch_dinner: 210,
    })),
  },
}));

vi.mock("@/shared/lib/firebase", () => ({
  db: {},
}));

vi.mock("@/shared/lib/date", () => ({
  getTodayInTimezone: vi.fn(() => "2026-09-04"),
}));

describe("useAdminDashboardMetrics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses getCountFromServer and pricingService to compute metrics", async () => {
    const res = useAdminDashboardMetrics();
    await new Promise((r) => setTimeout(r, 0));
    expect(res).toBeDefined();
    expect(res.data?.totalCustomers).toBe(3);
    expect(res.data?.activeDrivers).toBe(3);
    expect(res.data?.activeSubscriptions).toBe(3);
    expect(res.data?.todayOrders.total).toBe(1);
    expect(res.data?.revenueToday).toBe(150);
    expect(res.data?.driverStats.active).toBe(3);
    expect(res.data?.driverStats.available).toBe(3);
  });

  it("recomputes driverStats when activeDrivers updates from polling after order assignments (R4.16)", async () => {
    vi.mocked(getCountFromServer)
      .mockResolvedValueOnce({ data: () => ({ count: 10 }) } as any)
      .mockResolvedValueOnce({ data: () => ({ count: 4 }) } as any)
      .mockResolvedValueOnce({ data: () => ({ count: 8 }) } as any);

    vi.mocked(onSnapshot).mockImplementation((_q, cb: any) => {
      cb({
        size: 3,
        forEach: (fn: any) => {
          fn({
            data: () => ({
              status: "out_for_delivery",
              deliveryPartnerId: "drv-1",
            }),
          });
          fn({
            data: () => ({
              status: "ready_for_pickup",
              deliveryPartnerId: "drv-1",
            }),
          });
          fn({
            data: () => ({
              status: "delivered",
              deliveryPartnerId: "drv-2",
            }),
          });
        },
        docs: [],
      });
      return vi.fn();
    });

    const res = useAdminDashboardMetrics();
    await new Promise((r) => setTimeout(r, 0));

    expect(res.data?.activeDrivers).toBe(4);
    expect(res.data?.driverStats).toEqual({
      active: 4,
      busy: 1,
      available: 3,
      assignedOrders: 3,
      deliveredOrders: 1,
      pendingOrders: 2,
      avgOrdersPerDriver: 0.8,
      utilizationPercent: 25,
    });
  });

  it("tracks listener/poller errors per source and recovers health only when all errors clear (R4.15)", async () => {
    vi.mocked(getCountFromServer).mockResolvedValue({
      data: () => ({ count: 2 }),
    } as any);

    const listeners: Array<{ onNext: (s: any) => void; onError: (e: any) => void }> = [];
    vi.mocked(onSnapshot).mockImplementation((_q, onNext: any, onError: any) => {
      listeners.push({ onNext, onError });
      onNext({ size: 0, forEach: () => {}, docs: [] });
      return vi.fn();
    });

    const res = useAdminDashboardMetrics();
    await new Promise((r) => setTimeout(r, 0));

    expect(res.data?.firestoreStatus).toBe("connected");
    expect(res.data?.systemStatus).toBe("healthy");
    expect(listeners).toHaveLength(4);

    // 1. Orders listener (index 0) and feedback listener (index 1) both fail
    listeners[0].onError(new Error("orders offline"));
    listeners[1].onError(new Error("feedback offline"));
    expect(res.data?.firestoreStatus).toBe("offline");
    expect(res.data?.systemStatus).toBe("degraded");

    // 2. Orders listener recovers, but feedback listener is STILL failing -> must stay offline/degraded
    listeners[0].onNext({ size: 0, forEach: () => {}, docs: [] });
    expect(res.data?.firestoreStatus).toBe("offline");
    expect(res.data?.systemStatus).toBe("degraded");

    // 3. Feedback listener recovers -> all sources healthy -> recovers to connected/healthy
    listeners[1].onNext({ size: 2, forEach: () => {}, docs: [] });
    expect(res.data?.firestoreStatus).toBe("connected");
    expect(res.data?.systemStatus).toBe("healthy");
  });
});
