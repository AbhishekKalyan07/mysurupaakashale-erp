import { useMutation } from "@tanstack/react-query";
import { useEffect, useState, useMemo } from "react";
import { deliveryRepository } from "@/shared/services/firestore/deliveryRepository";
import { orderRepository } from "@/shared/services/firestore/orderRepository";
import {
  dailyDeliveryRepository,
  type DriverSession,
} from "@/shared/services/firestore/dailyDeliveryRepository";
import type { Order, OrderStatus } from "@/shared/types";

import { getAuth } from "firebase/auth";
import { auditRepository } from "@/shared/services/firestore/auditRepository";
import toast from "react-hot-toast";
import { extractErrorMessage } from "@/shared/utils/errorHandler";
import { serverTimestamp, Timestamp } from "firebase/firestore";
import {
  notifyOrderOutForDelivery,
  notifyOrderDelivered,
  notifyDeliveryFailed,
} from "@/shared/services/firestore/notificationService";
import { deliveryService } from "@/shared/services/business/deliveryService";

export function usePartnerBoard(
  partnerId: string,
  date: string,
  mealType: string,
  actorRole?: string,
) {
  const [allOrders, setAllOrders] = useState<Order[]>([]);
  const orders = useMemo(
    () => allOrders.filter((o) => o.mealType === mealType),
    [allOrders, mealType],
  );
  const [session, setSession] = useState<DriverSession | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!partnerId || !date || !mealType) {
      setAllOrders([]);
      setSession(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    let ordersUnsub = () => {};
    let sessionUnsub = () => {};

    ordersUnsub = deliveryRepository.subscribePartnerOrders(
      partnerId,
      date,
      undefined,
      (data) => {
        setAllOrders(data);
        setIsLoading(false);
      },
      (err) => {
        setError(err);
        setIsLoading(false);
      },
    );

    sessionUnsub = dailyDeliveryRepository.subscribeDriverSession(
      date,
      partnerId,
      (data) => setSession(data),
      (err) => console.error(err),
    );

    return () => {
      ordersUnsub();
      sessionUnsub();
    };
  }, [partnerId, date, mealType]);

  const allTerminal = useMemo(() => {
    const activeRouteOrders = orders.filter(
      (o) => !["cancelled", "skipped"].includes(o.status),
    );
    if (activeRouteOrders.length === 0) return false;
    return activeRouteOrders.every((o) =>
      ["delivered", "failed_delivery", "returned_delivery"].includes(o.status),
    );
  }, [orders]);

  const sessionStatus = useMemo(() => {
    const mealSession = session?.mealSessions?.[mealType];
    if (mealSession?.status) {
      return mealSession.status;
    }
    // Backward-compatibility: if legacy overall session is completed, but this meal route has active pending orders,
    // don't prematurely display route completed.
    if (session?.status === "completed") {
      const hasActivePending = orders.some(
        (o) =>
          ![
            "delivered",
            "failed_delivery",
            "returned_delivery",
            "cancelled",
            "skipped",
          ].includes(o.status),
      );
      if (hasActivePending) return "not_started";
    }
    return session?.status || "not_started";
  }, [session, mealType, orders]);

  const updateMutation = useMutation({
    mutationFn: async ({
      orderId,
      newStatus,
      deliveryResult,
    }: {
      orderId: string;
      newStatus: OrderStatus;
      deliveryResult?: { reasonCode: string; notes?: string };
    }) => {
      if (!actorRole || !actorRole.trim()) {
        throw new Error(
          "Authenticated actorRole is required to update delivery orders",
        );
      }
      const validatedRole = actorRole.trim();

      const { runTransaction, doc, serverTimestamp } =
        await import("firebase/firestore");
      const { db } = await import("@/shared/lib/firebase");

      await runTransaction(db, async (txn) => {
        const orderRef = doc(db, "orders", orderId);
        const orderSnap = await txn.get(orderRef);

        if (!orderSnap.exists()) {
          throw new Error("Order not found");
        }

        const currentData = orderSnap.data();
        if (
          currentData.deliveryPartnerId &&
          currentData.deliveryPartnerId !== partnerId
        ) {
          throw new Error("Order is not assigned to you.");
        }
        if (
          ["cancelled", "skipped", "delivered", "returned_delivery", "closed"].includes(
            currentData.status,
          )
        ) {
          throw new Error(`Order cannot be updated from status "${currentData.status}".`);
        }

        const payload: any = {
          status: newStatus,
          updatedAt: serverTimestamp(),
        };

        if (newStatus === "out_for_delivery" && !currentData.outForDeliveryAt) {
          payload.outForDeliveryAt = serverTimestamp();
        }

        if (newStatus === "delivered" && !currentData.deliveredAt) {
          payload.deliveredAt = serverTimestamp();
        }

        if (deliveryResult) {
          payload.deliveryResult = deliveryResult;
        }

        txn.update(orderRef, payload);
      });
      const user = getAuth().currentUser;
      if (user) {
        const actionMap: Record<string, string> = {
          picked_up: "delivery_pickup_started",
          out_for_delivery: "delivery_out",
          delivered: "delivery_completed",
          failed_delivery: "delivery_failed",
          returned_delivery: "delivery_returned",
        };
        const action = actionMap[newStatus] || "delivery_status_updated";
        await auditRepository.logAction(
          action,
          user.uid,
          validatedRole,
          user.displayName || "Delivery Partner",
          orderId,
          "order",
          deliveryResult,
        );
      }

      // Automatically update driver session stats
      if (newStatus === "picked_up") {
        // If it's the first pickup, or just keep updating total Picked Up
        await dailyDeliveryRepository.updateDriverSession(date, partnerId, {
          status: "picked_up",
          [`mealSessions.${mealType}`]: {
            ...(session?.mealSessions?.[mealType] || {}),
            status: "picked_up",
            pickedUpAt: serverTimestamp() as unknown as Timestamp,
            pickedUpBy: partnerId,
            totalAssigned: orders.length,
            delivered: orders.filter((o) => (o.id === orderId ? false : o.status === "delivered")).length,
            failed: orders.filter((o) => (o.id === orderId ? false : o.status === "failed_delivery")).length,
            returned: orders.filter((o) => (o.id === orderId ? false : o.status === "returned_delivery")).length,
          },
          pickup: {
            pickedUpAt: serverTimestamp() as unknown as Timestamp,
            pickedUpBy: partnerId,
            totalOrders: allOrders.length,
          },
        });
      } else if (
        newStatus === "out_for_delivery" &&
        session?.mealSessions?.[mealType]?.status !== "in_progress"
      ) {
        await dailyDeliveryRepository.updateDriverSession(date, partnerId, {
          status: "in_progress",
          [`mealSessions.${mealType}`]: {
            ...(session?.mealSessions?.[mealType] || {}),
            status: "in_progress",
            startedAt: serverTimestamp() as unknown as Timestamp,
            totalAssigned: orders.length,
            delivered: orders.filter((o) => (o.id === orderId ? false : o.status === "delivered")).length,
            failed: orders.filter((o) => (o.id === orderId ? false : o.status === "failed_delivery")).length,
            returned: orders.filter((o) => (o.id === orderId ? false : o.status === "returned_delivery")).length,
          },
          deliverySession: {
            ...session?.deliverySession,
            startedAt:
              session?.deliverySession?.startedAt ||
              (serverTimestamp() as unknown as Timestamp),
            totalAssigned: allOrders.length,
          } as any,
        });
      } else if (
        ["delivered", "failed_delivery", "returned_delivery"].includes(newStatus)
      ) {
        const updatedOrders = orders.map((o) =>
          o.id === orderId ? { ...o, status: newStatus as OrderStatus } : o,
        );
        await dailyDeliveryRepository.updateDriverSession(date, partnerId, {
          [`mealSessions.${mealType}`]: {
            ...(session?.mealSessions?.[mealType] || {}),
            status:
              session?.mealSessions?.[mealType]?.status === "picked_up"
                ? "in_progress"
                : session?.mealSessions?.[mealType]?.status || "in_progress",
            totalAssigned: orders.length,
            delivered: updatedOrders.filter((o) => o.status === "delivered").length,
            failed: updatedOrders.filter((o) => o.status === "failed_delivery").length,
            returned: updatedOrders.filter((o) => o.status === "returned_delivery").length,
          },
        });
      }

      // Send notifications fire-and-forget
      const order = await orderRepository.getById(orderId).catch(() => null);
      if (order) {
        const mealType = order.mealType ?? "meal";
        if (newStatus === "out_for_delivery") {
          notifyOrderOutForDelivery(order.customerId, orderId, mealType).catch(
            console.error,
          );
        } else if (newStatus === "delivered") {
          notifyOrderDelivered(order.customerId, orderId, mealType).catch(
            console.error,
          );
        } else if (
          newStatus === "failed_delivery" ||
          newStatus === "returned_delivery"
        ) {
          notifyDeliveryFailed(order.customerId, orderId, mealType).catch(
            console.error,
          );
        }
      }
    },
    onSuccess: () => {
      toast.success("Status updated");
    },
    onError: (err: unknown) => {
      toast.error(extractErrorMessage(err, "Failed to update status"));
    },
  });

  const completeRouteMutation = useMutation({
    mutationFn: async () => {
      if (!actorRole || !actorRole.trim()) {
        throw new Error(
          "Authenticated actorRole is required to complete delivery route",
        );
      }
      const validatedRole = actorRole.trim();

      // 1. Fetch fresh orders directly from Firestore to avoid race conditions
      // with the local optimistic/stale state.
      const { where } = await import("firebase/firestore");
      const freshOrders = await orderRepository.list(
        where("deliveryPartnerId", "==", partnerId),
        where("date", "==", date),
        where("mealType", "==", mealType),
      );

      const activeRouteOrders = freshOrders.filter(
        (o) => !["cancelled", "skipped"].includes(o.status),
      );
      const isAllTerminal =
        activeRouteOrders.length > 0 &&
        activeRouteOrders.every((o) =>
          ["delivered", "failed_delivery", "returned_delivery"].includes(
            o.status,
          ),
        );

      if (activeRouteOrders.length === 0) {
        throw new Error("No active orders found for this shift.");
      }

      if (!isAllTerminal) {
        throw new Error(
          "Not all orders are complete. Please finish all deliveries before completing the route.",
        );
      }

      const summary = deliveryService.getDeliverySummary(activeRouteOrders);

      // Check if all today's orders across all shifts are complete
      const allTodayOrders = await orderRepository.list(
        where("deliveryPartnerId", "==", partnerId),
        where("date", "==", date),
      );
      const activeAllToday = allTodayOrders.filter(
        (o) => !["cancelled", "skipped"].includes(o.status),
      );
      const isEntireDayComplete =
        activeAllToday.length > 0 &&
        activeAllToday.every((o) =>
          ["delivered", "failed_delivery", "returned_delivery"].includes(
            o.status,
          ),
        );

      const fullDaySummary = deliveryService.getDeliverySummary(activeAllToday);

      await dailyDeliveryRepository.updateDriverSession(date, partnerId, {
        status: isEntireDayComplete ? "completed" : "in_progress",
        [`mealSessions.${mealType}`]: {
          status: "completed",
          startedAt:
            session?.mealSessions?.[mealType]?.startedAt ||
            session?.deliverySession?.startedAt ||
            null,
          completedAt: serverTimestamp() as unknown as Timestamp,
          totalAssigned: summary.assigned,
          delivered: summary.delivered,
          failed: summary.failed,
          returned: summary.returned,
        },
        deliverySession: {
          ...session?.deliverySession,
          startedAt: session?.deliverySession?.startedAt || null,
          completedAt: isEntireDayComplete
            ? (serverTimestamp() as unknown as Timestamp)
            : session?.deliverySession?.completedAt || null,
          totalAssigned: fullDaySummary.assigned,
          delivered: fullDaySummary.delivered,
          failed: fullDaySummary.failed,
          returned: fullDaySummary.returned,
        },
      });

      const user = getAuth().currentUser;
      if (user) {
        await auditRepository.logAction(
          "delivery_route_completed",
          user.uid,
          validatedRole,
          user.displayName || "Delivery Partner",
          partnerId,
          "route",
          {
            delivered: summary.delivered,
            failed: summary.failed,
            returned: summary.returned,
          },
        );
      }
    },
    onSuccess: () => {
      toast.success("Route completed successfully");
    },
    onError: (err: unknown) => {
      toast.error(extractErrorMessage(err, "Failed to complete route"));
    },
  });

  return {
    orders,
    session,
    sessionStatus,
    allTerminal,
    isLoading,
    error,
    updateMutation,
    completeRouteMutation,
  };
}
