import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  where,
  collection,
  query,
  onSnapshot,
  getCountFromServer,
  Timestamp,
  orderBy,
} from "firebase/firestore";
import { db } from "@/shared/lib/firebase";
import { pricingService } from "@/shared/services/business/pricingService";

import type { Order } from "@/shared/types";
import { getTodayInTimezone } from "@/shared/lib/date";

export interface AdminMetrics {
  totalCustomers: number;
  activeDrivers: number;
  activeSubscriptions: number;
  todayOrders: {
    total: number;
    scheduled: number;
    preparing: number;
    ready: number;
    outForDelivery: number;
    delivered: number;
    cancelled: number;
    unassigned: number;
    failedDeliveries: number;
    avgDeliveryTimeMins: number;
  };
  revenueToday: number;
  failedPayments: number;
  openComplaints: number;
  kitchenSLA: number; // percentage ready out of expected
  deliverySLA: number; // percentage delivered out of outForDelivery
  kitchenSLAStats: {
    preparingCount: number;
    packingCount: number;
    packedCount: number;
    readyCount: number;
    avgPrepTimeMins: number;
    avgPackTimeMins: number;
  };
  driverStats: {
    active: number;
    busy: number;
    available: number;
    assignedOrders: number;
    deliveredOrders: number;
    pendingOrders: number;
    avgOrdersPerDriver: number;
    utilizationPercent: number;
  };
  systemStatus: "healthy" | "degraded" | "down";
  firestoreStatus: "connected" | "offline";
  generationRuns: import("@/shared/types").OrderGenerationRun[];
}

type MetricSource = "counts" | "orders" | "feedback" | "payments" | "runs";

function createInitialAdminMetrics(): AdminMetrics {
  return {
    totalCustomers: 0,
    activeDrivers: 0,
    activeSubscriptions: 0,
    todayOrders: {
      total: 0,
      scheduled: 0,
      preparing: 0,
      ready: 0,
      outForDelivery: 0,
      delivered: 0,
      cancelled: 0,
      unassigned: 0,
      failedDeliveries: 0,
      avgDeliveryTimeMins: 0,
    },
    revenueToday: 0,
    failedPayments: 0,
    openComplaints: 0,
    kitchenSLA: 100,
    deliverySLA: 100,
    kitchenSLAStats: {
      preparingCount: 0,
      packingCount: 0,
      packedCount: 0,
      readyCount: 0,
      avgPrepTimeMins: 0,
      avgPackTimeMins: 0,
    },
    driverStats: {
      active: 0,
      busy: 0,
      available: 0,
      assignedOrders: 0,
      deliveredOrders: 0,
      pendingOrders: 0,
      avgOrdersPerDriver: 0,
      utilizationPercent: 0,
    },
    systemStatus: "healthy",
    firestoreStatus: "connected",
    generationRuns: [],
  };
}

function buildDriverStats(
  activeDrivers: number,
  orderCounts?: Partial<{
    busy: number;
    assignedOrders: number;
    deliveredOrders: number;
    pendingOrders: number;
  }>,
): AdminMetrics["driverStats"] {
  const {
    busy = 0,
    assignedOrders = 0,
    deliveredOrders = 0,
    pendingOrders = 0,
  } = orderCounts ?? {};
  const available = Math.max(0, activeDrivers - busy);
  const avgOrdersPerDriver =
    activeDrivers > 0
      ? Math.round((assignedOrders / activeDrivers) * 10) / 10
      : 0;
  const utilizationPercent =
    activeDrivers > 0 ? Math.round((busy / activeDrivers) * 100) : 0;

  return {
    active: activeDrivers,
    busy,
    available,
    assignedOrders,
    deliveredOrders,
    pendingOrders,
    avgOrdersPerDriver,
    utilizationPercent,
  };
}

export function useAdminDashboardMetrics() {
  const queryClient = useQueryClient();
  const today = getTodayInTimezone();

  const queryKey = useMemo(
    () => ["admin", "dashboard", "metrics", today],
    [today],
  );

  useEffect(() => {
    const sourceErrors = new Map<MetricSource, boolean>();

    const getHealthStatus = (): Pick<
      AdminMetrics,
      "firestoreStatus" | "systemStatus"
    > => {
      const hasError = Array.from(sourceErrors.values()).some(Boolean);
      return {
        firestoreStatus: hasError ? "offline" : "connected",
        systemStatus: hasError ? "degraded" : "healthy",
      };
    };

    const updateMetrics = (partial: Partial<AdminMetrics>) => {
      queryClient.setQueryData<AdminMetrics>(queryKey, (old) => ({
        ...createInitialAdminMetrics(),
        ...old,
        ...partial,
      }));
    };

    const markSourceSuccess = (
      source: MetricSource,
      partial: Partial<AdminMetrics>,
    ) => {
      sourceErrors.delete(source);
      updateMetrics({
        ...partial,
        ...getHealthStatus(),
      });
    };

    const markSourceError = (source: MetricSource) => {
      sourceErrors.set(source, true);
      updateMetrics(getHealthStatus());
    };

    let isCancelled = false;

    const fetchAggregateCounts = async () => {
      try {
        const [customersSnap, driversSnap, subsSnap] = await Promise.all([
          getCountFromServer(
            query(collection(db, "users"), where("role", "==", "customer")),
          ),
          getCountFromServer(
            query(
              collection(db, "users"),
              where("role", "==", "delivery_partner"),
              where("isActive", "==", true),
            ),
          ),
          getCountFromServer(
            query(
              collection(db, "subscriptions"),
              where("status", "==", "active"),
            ),
          ),
        ]);
        if (isCancelled) return;
        sourceErrors.delete("counts");
        const nextActiveDrivers = driversSnap.data().count;
        queryClient.setQueryData<AdminMetrics>(queryKey, (old) => {
          const base = { ...createInitialAdminMetrics(), ...old };
          return {
            ...base,
            totalCustomers: customersSnap.data().count,
            activeDrivers: nextActiveDrivers,
            activeSubscriptions: subsSnap.data().count,
            driverStats: buildDriverStats(nextActiveDrivers, base.driverStats),
            ...getHealthStatus(),
          };
        });
      } catch {
        if (!isCancelled) {
          markSourceError("counts");
        }
      }
    };

    void fetchAggregateCounts();
    const countsInterval = setInterval(fetchAggregateCounts, 60_000);

    const unsubOrders = onSnapshot(
      query(collection(db, "orders"), where("date", "==", today)),
      (snap) => {
        let scheduled = 0,
          preparing = 0,
          packing = 0,
          packed = 0,
          ready = 0,
          outForDelivery = 0;
        let delivered = 0,
          cancelled = 0,
          unassigned = 0,
          failedDeliveries = 0;
        let revenue = 0;
        const deliveredSubOrders = new Map<string, Order[]>();
        let nonSubDeliveredRevenue = 0;

        let preparingCount = 0,
          packingCount = 0,
          packedCount = 0,
          readyCount = 0;
        let totalPrepMins = 0,
          prepSamples = 0;
        let totalPackMins = 0,
          packSamples = 0;
        let totalDeliveryMins = 0,
          deliverySamples = 0;

        snap.forEach((doc) => {
          const data = doc.data() as Order;
          if (data.status === "scheduled") scheduled++;
          if (data.status === "preparing") preparing++;
          if (data.status === "packing") packing++;
          if (data.status === "packed") packed++;
          if (data.status === "ready_for_pickup") ready++;
          if (data.status === "out_for_delivery") outForDelivery++;
          if (data.status === "delivered") delivered++;
          if (data.status === "cancelled") cancelled++;
          if (data.status === "failed_delivery") failedDeliveries++;

          if (data.kitchenStatus === "scheduled") preparingCount++;
          if (data.kitchenStatus === "packing") packingCount++;
          if (data.kitchenStatus === "packed") packedCount++;
          if (data.kitchenStatus === "ready_for_pickup") readyCount++;

          if (data.packingAt && data.preparingAt) {
            const prepTime =
              (data.packingAt.toMillis() - data.preparingAt.toMillis()) / 60000;
            if (prepTime > 0 && prepTime < 300) {
              totalPrepMins += prepTime;
              prepSamples++;
            }
          }
          if (data.readyAt && data.packingAt) {
            const packTime =
              (data.readyAt.toMillis() - data.packingAt.toMillis()) / 60000;
            if (packTime > 0 && packTime < 300) {
              totalPackMins += packTime;
              packSamples++;
            }
          }

          if (
            data.outForDeliveryAt &&
            (data.deliveredAt || data.updatedAt) &&
            data.status === "delivered"
          ) {
            const endMillis = data.deliveredAt
              ? data.deliveredAt.toMillis()
              : data.updatedAt?.toMillis();
            if (endMillis) {
              const delTime =
                (endMillis - data.outForDeliveryAt.toMillis()) / 60000;
              if (delTime > 0 && delTime < 600) {
                totalDeliveryMins += delTime;
                deliverySamples++;
              }
            }
          }

          if (
            !data.deliveryPartnerId &&
            data.status !== "cancelled" &&
            data.status !== "delivered" &&
            data.status !== "failed_delivery" &&
            data.status !== "skipped"
          ) {
            unassigned++;
          }

          if (data.status === "delivered") {
            if (data.subscriptionId) {
              const list = deliveredSubOrders.get(data.subscriptionId) || [];
              list.push(data);
              deliveredSubOrders.set(data.subscriptionId, list);
            } else {
              nonSubDeliveredRevenue += data.price || 0;
            }
          }
        });

        for (const [, subOrders] of Array.from(deliveredSubOrders.entries())) {
          const first = subOrders[0];
          const tier = first.planTier || "regular";
          const matrix = pricingService.resolveSyncBasePricing(
            today,
            tier,
          ) as unknown as Record<string, number>;
          const meals = subOrders.map((o) => o.mealType);
          const sortedMeals: string[] = [];
          if (meals.includes("breakfast")) sortedMeals.push("breakfast");
          if (meals.includes("lunch")) sortedMeals.push("lunch");
          if (meals.includes("dinner")) sortedMeals.push("dinner");
          const key = sortedMeals.join("_");
          const qty = first.mealQuantity || 1;
          if (key && matrix[key] !== undefined) {
            revenue += matrix[key] * qty;
          } else {
            revenue += subOrders.reduce((sum, o) => sum + (o.price || 0), 0);
          }
        }
        revenue += nonSubDeliveredRevenue;

        const totalKitchenExpected =
          scheduled +
          preparing +
          packing +
          packed +
          ready +
          outForDelivery +
          delivered;
        const kitchenSLA =
          totalKitchenExpected === 0
            ? 100
            : Math.round(
              ((ready + outForDelivery + delivered) / totalKitchenExpected) *
              100,
            );

        const totalDeliveryExpected =
          outForDelivery + delivered + failedDeliveries;
        const deliverySLA =
          totalDeliveryExpected === 0
            ? 100
            : Math.round((delivered / totalDeliveryExpected) * 100);

        const avgPrepTimeMins =
          prepSamples > 0 ? Math.round(totalPrepMins / prepSamples) : 0;
        const avgPackTimeMins =
          packSamples > 0 ? Math.round(totalPackMins / packSamples) : 0;
        const avgDeliveryTimeMins =
          deliverySamples > 0
            ? Math.round(totalDeliveryMins / deliverySamples)
            : 0;

        // Calculate Driver Stats
        const driverAssignments = new Map<
          string,
          { pending: number; delivered: number; total: number }
        >();

        snap.forEach((doc) => {
          const data = doc.data() as Order;
          if (
            data.deliveryPartnerId &&
            !["cancelled", "skipped"].includes(data.status)
          ) {
            const current = driverAssignments.get(data.deliveryPartnerId) || {
              pending: 0,
              delivered: 0,
              total: 0,
            };
            current.total++;
            if (
              [
                "ready_for_pickup",
                "out_for_delivery",
                "scheduled",
                "preparing",
              ].includes(data.status)
            ) {
              current.pending++;
            }
            if (data.status === "delivered") {
              current.delivered++;
            }
            driverAssignments.set(data.deliveryPartnerId, current);
          }
        });

        // The overall active drivers are captured in unsubUsers, so we will merge this with previous state
        // For the sake of this scope, busy drivers are those with pending > 0
        const busyDrivers = Array.from(driverAssignments.values()).filter(
          (d) => d.pending > 0,
        ).length;
        const assignedOrders = Array.from(driverAssignments.values()).reduce(
          (sum, d) => sum + d.total,
          0,
        );
        const deliveredOrders = Array.from(driverAssignments.values()).reduce(
          (sum, d) => sum + d.delivered,
          0,
        );
        const pendingOrders = Array.from(driverAssignments.values()).reduce(
          (sum, d) => sum + d.pending,
          0,
        );

        sourceErrors.delete("orders");
        queryClient.setQueryData<AdminMetrics>(queryKey, (old) => {
          const base = { ...createInitialAdminMetrics(), ...old };
          const totalActiveDrivers = base.activeDrivers || 0;

          return {
            ...base,
            todayOrders: {
              total: snap.size,
              scheduled,
              preparing,
              ready,
              outForDelivery,
              delivered,
              cancelled,
              unassigned,
              failedDeliveries,
              avgDeliveryTimeMins,
            },
            revenueToday: revenue,
            kitchenSLA,
            deliverySLA,
            kitchenSLAStats: {
              preparingCount,
              packingCount,
              packedCount,
              readyCount,
              avgPrepTimeMins,
              avgPackTimeMins,
            },
            driverStats: buildDriverStats(totalActiveDrivers, {
              busy: busyDrivers,
              assignedOrders,
              deliveredOrders,
              pendingOrders,
            }),
            ...getHealthStatus(),
          };
        });
      },
      (_error) => {
        // If offline or permission denied
        markSourceError("orders");
      },
    );

    const unsubFeedback = onSnapshot(
      query(
        collection(db, "feedback"),
        where("status", "in", ["new", "investigating"]),
      ),
      (snap) => markSourceSuccess("feedback", { openComplaints: snap.size }),
      (_error) => markSourceError("feedback"),
    );

    // Calculate IST boundaries for 'today'
    const year = parseInt(today.split("-")[0]);
    const month = parseInt(today.split("-")[1]);
    const day = parseInt(today.split("-")[2]);
    const paddedMonth = month.toString().padStart(2, "0");
    const paddedDay = day.toString().padStart(2, "0");

    // Create Date objects representing start and end of 'today' in IST
    const startOfTodayIST = new Date(
      `${year}-${paddedMonth}-${paddedDay}T00:00:00+05:30`,
    );
    const endOfTodayIST = new Date(
      `${year}-${paddedMonth}-${paddedDay}T23:59:59.999+05:30`,
    );

    const unsubPayments = onSnapshot(
      query(
        collection(db, "payments"),
        where("status", "==", "failed"),
        where("createdAt", ">=", Timestamp.fromDate(startOfTodayIST)),
        where("createdAt", "<=", Timestamp.fromDate(endOfTodayIST)),
        orderBy("createdAt", "desc"),
      ),
      (snap) => {
        markSourceSuccess("payments", { failedPayments: snap.size });
      },
      (_error) => markSourceError("payments"),
    );

    const unsubRuns = onSnapshot(
      query(collection(db, "orderGenerationRuns"), where("date", "==", today)),
      (snap) => {
        const runs = snap.docs.map(
          (doc) => doc.data() as import("@/shared/types").OrderGenerationRun,
        );
        markSourceSuccess("runs", { generationRuns: runs });
      },
      (_error) => markSourceError("runs"),
    );

    return () => {
      isCancelled = true;
      clearInterval(countsInterval);
      unsubOrders();
      unsubFeedback();
      unsubPayments();
      unsubRuns();
    };
  }, [queryClient, today, queryKey]);

  return useQuery({
    queryKey,
    queryFn: async (): Promise<AdminMetrics> => createInitialAdminMetrics(),
    staleTime: Infinity,
  });
}
