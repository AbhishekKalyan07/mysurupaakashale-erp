import { describe, it, expect, vi, beforeEach } from "vitest";
import { useAdminDashboardMetrics } from "../useAdminDashboardMetrics";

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
  });
});
