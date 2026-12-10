import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useMemo } from "react";
import { deliveryRepository } from "@/shared/services/firestore/deliveryRepository";
import { orderRepository } from "@/shared/services/firestore/orderRepository";
import type { Order } from "@/shared/types";
import { queryKeys } from "@/shared/lib/queryKeys";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { where } from "firebase/firestore";
import { auditRepository } from "@/shared/services/firestore/auditRepository";
import toast from "react-hot-toast";
import { extractErrorMessage } from "@/shared/utils/errorHandler";
import {
  notifyOrderOutForDelivery,
  notifyOrderDelivered,
  notifyDeliveryFailed,
} from "@/shared/services/firestore/notificationService";

export function useUnassignedOrders(date: string) {
  const queryClient = useQueryClient();
  const queryKey = useMemo(
    () => queryKeys.delivery.unassignedOrders(date),
    [date],
  );

  useEffect(() => {
    if (!date) return;
    const unsub = deliveryRepository.subscribeUnassignedOrders(date, (data) =>
      queryClient.setQueryData(queryKey, data),
    );
    return () => unsub();
  }, [date, queryClient, queryKey]);

  return useQuery({
    queryKey,
    queryFn: () => deliveryRepository.getUnassignedOrders(date),
    enabled: !!date,
    staleTime: Infinity,
  });
}

export function useAssignedOrders(date: string) {
  const queryClient = useQueryClient();
  const queryKey = useMemo(
    () => queryKeys.delivery.assignedOrders(date),
    [date],
  );

  useEffect(() => {
    if (!date) return;
    const unsub = deliveryRepository.subscribeAssignedOrders(date, (data) =>
      queryClient.setQueryData(queryKey, data),
    );
    return () => unsub();
  }, [date, queryClient, queryKey]);

  return useQuery({
    queryKey,
    queryFn: () => deliveryRepository.getAssignedOrders(date),
    enabled: !!date,
    staleTime: Infinity,
  });
}

export function usePartnerOrders(partnerId: string, date: string) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!partnerId || !date) {
      setOrders([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const unsubscribe = deliveryRepository.subscribePartnerOrders(
      partnerId,
      date,
      undefined,
      (data) => {
        setOrders(data);
        setIsLoading(false);
      },
      (err) => {
        setError(err);
        setIsLoading(false);
      },
    );

    return () => unsubscribe();
  }, [partnerId, date]);

  return { orders, isLoading, error };
}

export function useAssignDelivery() {
  const queryClient = useQueryClient();
  const { firebaseUser, role, profile } = useAuth();
  return useMutation({
    mutationFn: async ({
      orderIds,
      partnerId,
    }: {
      orderIds: string[];
      partnerId: string;
    }) => {
      await deliveryRepository.assignOrders(orderIds, partnerId);
      if (firebaseUser) {
        await auditRepository.logAction(
          "order_assigned",
          firebaseUser.uid,
          role || "admin",
          profile?.fullName || firebaseUser.displayName || "Staff",
          orderIds.join(","),
          "order",
          { partnerId },
        );
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.delivery.base,
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.kitchen.base }); // because orders were updated
      toast.success("Orders assigned successfully");
    },
    onError: (err: unknown) => {
      toast.error(extractErrorMessage(err, "Failed to assign orders"));
    },
  });
}

export function useReassignDelivery() {
  const queryClient = useQueryClient();
  const { firebaseUser, role, profile } = useAuth();
  return useMutation({
    mutationFn: async ({
      orderId,
      partnerId,
    }: {
      orderId: string;
      partnerId: string | null;
    }) => {
      await deliveryRepository.reassignOrder(orderId, partnerId);
      if (firebaseUser) {
        await auditRepository.logAction(
          partnerId ? "order_reassigned" : "order_unassigned",
          firebaseUser.uid,
          role || "admin",
          profile?.fullName || firebaseUser.displayName || "Staff",
          orderId,
          "order",
          { partnerId },
        );
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.delivery.base,
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.kitchen.base });
      toast.success("Order reassigned successfully");
    },
    onError: (err: unknown) => {
      toast.error(extractErrorMessage(err, "Failed to reassign order"));
    },
  });
}

export function useUpdateDeliveryStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      orderId,
      newStatus,
    }: {
      orderId: string;
      newStatus: string;
    }) => {
      await deliveryRepository.updateDeliveryStatus(orderId, newStatus);

      // Send customer notification — fire-and-forget (never block the status update).
      // Resolve order from cache first; fall back to a single Firestore read.
      const resolveOrder = async (): Promise<Order | null> => {
        // Try to find the order in any kitchen query cache entry
        const cached = queryClient
          .getQueriesData<Order[]>({ queryKey: queryKeys.kitchen.base })
          .flatMap(([, data]) => data ?? [])
          .find((o) => o.id === orderId);
        if (cached) return cached;
        // Fall back to Firestore
        return orderRepository.getById(orderId).catch(() => null);
      };

      resolveOrder()
        .then((order) => {
          if (!order) return;
          const mealType = order.mealType ?? "meal";
          if (newStatus === "out_for_delivery") {
            return notifyOrderOutForDelivery(
              order.customerId,
              orderId,
              mealType,
            );
          } else if (newStatus === "delivered") {
            notifyOrderDelivered(order.customerId, orderId, mealType).catch(
              console.error,
            );
            import("@/shared/services/firestore/notificationService")
              .then((m) => {
                // Get accounts users and notify them
                import("@/shared/services/firestore/userRepository")
                  .then((userRepo) => {
                    userRepo.userRepository
                      .list(where("role", "==", "accounts"))
                      .then((accounts) => {
                        accounts.forEach((acc) =>
                          m
                            .notifyAccountsDelivered(acc.id, orderId, mealType)
                            .catch(console.error),
                        );
                      })
                      .catch(console.error);
                  })
                  .catch(console.error);
              })
              .catch(console.error);

            import("@/shared/services/firestore/auditRepository")
              .then((m) => {
                m.auditRepository
                  .logAction(
                    "order_delivered",
                    order.deliveryPartnerId || "system",
                    "delivery_partner",
                    "Driver",
                    orderId,
                    "order",
                  )
                  .catch(console.error);
              })
              .catch(console.error);

            return;
          } else if (newStatus === "failed_delivery") {
            return notifyDeliveryFailed(order.customerId, orderId, mealType);
          }
        })
        .catch((err) =>
          console.error("[useUpdateDeliveryStatus] notification failed:", err),
        );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.delivery.base,
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.kitchen.base });
      toast.success("Status updated successfully");
    },
    onError: (err: unknown) => {
      toast.error(extractErrorMessage(err, "Failed to update status"));
    },
  });
}
