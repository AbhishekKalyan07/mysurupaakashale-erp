import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { orderRepository } from "@/shared/services/firestore/orderRepository";
import { deliveryRepository } from "@/shared/services/firestore/deliveryRepository";

import { queryKeys } from "@/shared/lib/queryKeys";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { auditRepository } from "@/shared/services/firestore/auditRepository";
import toast from "react-hot-toast";
import { extractErrorMessage } from "@/shared/utils/errorHandler";
import { deliveryService } from "@/shared/services/business/deliveryService";
import type { Order } from "@/shared/types";

export function useDeliveryBoard(date: string) {
  const queryClient = useQueryClient();
  const { firebaseUser, role, profile } = useAuth();

  const effectiveKitchenId =
    role === "admin"
      ? undefined
      : (profile as { kitchenId?: string } | null)?.kitchenId;
  const queryKey = useMemo(
    () => ["delivery", "dayOrders", date, effectiveKitchenId ?? "all"] as const,
    [date, effectiveKitchenId],
  );

  useEffect(() => {
    if (!date) return;
    const unsub = orderRepository.subscribeToDayOrders(
      date,
      effectiveKitchenId,
      (data: Order[]) => queryClient.setQueryData(queryKey, data),
    );
    return () => unsub();
  }, [date, effectiveKitchenId, queryClient, queryKey]);

  const { data: allOrders = [], isLoading } = useQuery({
    queryKey,
    queryFn: () => orderRepository.getByDate(date, effectiveKitchenId),
    enabled: !!date,
    staleTime: Infinity,
  });

  const summary = useMemo(
    () => deliveryService.getDeliverySummary(allOrders),
    [allOrders],
  );

  const reassignMutation = useMutation({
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
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      queryClient.invalidateQueries({ queryKey: queryKeys.kitchen.dayOrders(date) });
      toast.success("Order assignment updated");
    },
    onError: (err: unknown) => {
      toast.error(extractErrorMessage(err, "Failed to update assignment"));
    },
  });

  return {
    allOrders,
    summary,
    isLoading,
    reassignMutation,
  };
}
