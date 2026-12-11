import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { getAuth } from "firebase/auth";
import toast from "react-hot-toast";
import type { QueryDocumentSnapshot } from "firebase/firestore";
import { subscriptionRepository } from "@/shared/services/firestore/subscriptionRepository";
import {
  subscriptionService,
  type AdminCreateSubscriptionInput,
} from "@/shared/services/business/subscriptionService";
import { userRepository } from "@/shared/services/firestore/userRepository";
import { mealPlanRepository } from "@/shared/services/firestore/mealPlanRepository";
import { auditRepository } from "@/shared/services/firestore/auditRepository";
import {
  notifySubscriptionRejected,
  notifySubscriptionPaused,
  notifySubscriptionResumed,
} from "@/shared/services/firestore/notificationService";
import type { Subscription, SubscriptionStatus, MealPreference } from "@/shared/types";
import { queryKeys } from "@/shared/lib/queryKeys";

export type AdminStatusFilter = SubscriptionStatus | "all";

/** A subscription row enriched with the display fields the admin table needs — Subscription itself only stores customerId/planId. */
export interface SubscriptionRow extends Subscription {
  customerName: string;
  customerDisplayId?: string | null;
  customerPhone: string;
  customerAddress: string | null;
  planName: string;
  preferencesText: string;
  deliveryPartnerName: string | null;
}

/**
 * Resolves customerName/customerPhone/planName for a page of subscriptions.
 * Fetches each unique customer/plan through the shared queryClient cache
 * (fetchQuery dedupes and reuses results across pages and tabs — a repeat
 * customer or plan across rows costs one Firestore read total, not one per row).
 */
async function attachDisplayFields(
  subscriptions: Subscription[],
  queryClient: QueryClient,
): Promise<SubscriptionRow[]> {
  const customerIds = [...new Set(subscriptions.map((s) => s.customerId))];
  const planIds = [...new Set(subscriptions.map((s) => s.planId))];
  const deliveryPartnerIds = [
    ...new Set(
      subscriptions
        .map((s) => s.deliveryPartnerId)
        .filter((id): id is string => !!id),
    ),
  ];

  const [customers, plans, deliveryPartners] = await Promise.all([
    Promise.all(
      customerIds.map((id) =>
        queryClient.fetchQuery({
          queryKey: ["user", id],
          queryFn: () => userRepository.getById(id),
          staleTime: 5 * 60_000,
        }),
      ),
    ),
    Promise.all(
      planIds.map((id) =>
        queryClient.fetchQuery({
          queryKey: ["plan", id],
          queryFn: () => mealPlanRepository.getById(id),
          staleTime: 5 * 60_000,
        }),
      ),
    ),
    Promise.all(
      deliveryPartnerIds.map((id) =>
        queryClient.fetchQuery({
          queryKey: ["user", id],
          queryFn: () => userRepository.getById(id),
          staleTime: 5 * 60_000,
        }),
      ),
    ),
  ]);

  const customerById = new Map(customerIds.map((id, i) => [id, customers[i]]));
  const planById = new Map(planIds.map((id, i) => [id, plans[i]]));
  const dpById = new Map(
    deliveryPartnerIds.map((id, i) => [id, deliveryPartners[i]]),
  );

  return subscriptions
    .filter((sub) => {
      const customer = customerById.get(sub.customerId);
      return customer != null; // Ensure the customer exists and hasn't been deleted
    })
    .map((sub) => {
      const customer = customerById.get(sub.customerId)!;
      const plan = planById.get(sub.planId);

      let formattedAddress = null;
      if (customer.role === "customer") {
        const addrList = customer.role === "customer" ? customer.addresses : [];
        const defaultId =
          customer.role === "customer" ? customer.defaultAddressId : null;
        const addr =
          addrList.find((a: any) => a.id === defaultId) || addrList[0];
        if (addr) {
          formattedAddress =
            [addr.line1, addr.line2, addr.city].filter(Boolean).join(", ") +
            (addr.pincode ? ` - ${addr.pincode}` : "");
        }
      }

      let preferencesText = "";
      if (plan && sub.mealPreferences) {
        const prefs = sub.mealPreferences.map((pref) => {
          const slot = plan.mealSlots.find(
            (s: any) => s.mealType === pref.mealType,
          );
          let option = slot?.options?.find(
            (o: any) => o.id === pref.selectedOptionId,
          );
          if (!option && slot && slot.options && slot.options.length > 0) {
            option = slot.options[0];
          }
          if (option) return option.label;
          return pref.mealType;
        });
        preferencesText = prefs.join(" • ");
      }

      const dp = sub.deliveryPartnerId
        ? dpById.get(sub.deliveryPartnerId)
        : null;

      return {
        ...sub,
        customerName: customer.fullName,
        customerDisplayId: customer.displayId,
        customerPhone: customer.phone,
        customerAddress: formattedAddress,
        planName: plan?.name ?? sub.planTier,
        preferencesText,
        deliveryPartnerName: dp?.fullName ?? null,
      };
    });
}

// ── Admin: paginated subscriptions list by status ──────────────────────────────
export function useAdminSubscriptions(status: AdminStatusFilter) {
  const queryClient = useQueryClient();

  return useInfiniteQuery({
    queryKey: queryKeys.subscriptions.adminList(status),
    queryFn: async ({
      pageParam,
    }: {
      pageParam: QueryDocumentSnapshot<Subscription> | undefined;
    }) => {
      const filter = status === "all" ? {} : { status };
      const { subscriptions, lastDoc } =
        await subscriptionRepository.getSubscriptionsPaginated(
          filter,
          20,
          pageParam,
        );
      const rows = await attachDisplayFields(subscriptions, queryClient);
      return { rows, lastDoc };
    },
    initialPageParam: undefined as
      QueryDocumentSnapshot<Subscription> | undefined,
    getNextPageParam: (lastPage) => lastPage.lastDoc ?? undefined,
    staleTime: 0,
  });
}

function invalidateSubscriptionLists(
  queryClient: ReturnType<typeof useQueryClient>,
  subscription: Subscription,
) {
  queryClient.invalidateQueries({ queryKey: ["subscriptions", "admin"] });
  queryClient.invalidateQueries({ queryKey: queryKeys.subscriptions.all });
  queryClient.invalidateQueries({
    queryKey: queryKeys.subscriptions.detail(subscription.id),
  });
  queryClient.invalidateQueries({
    queryKey: queryKeys.subscriptions.active(subscription.customerId),
  });
  queryClient.invalidateQueries({ queryKey: queryKeys.payments.all });
  queryClient.invalidateQueries({ queryKey: ["invoices"] });
  queryClient.invalidateQueries({ queryKey: queryKeys.accounts.base });
  queryClient.invalidateQueries({ queryKey: ["orders"] });
  queryClient.invalidateQueries({ queryKey: ["customer-today-orders"] });
}

export interface ApproveSubscriptionParams {
  subscription: Subscription;
  paymentId?: string;
  confirmation?: { confirmedUnpaid: boolean };
  reason?: string;
}

// ── Admin: approve a pending/draft subscription ─────────────────────────────────
export function useApproveSubscription() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (args: Subscription | ApproveSubscriptionParams) => {
      const subscription = 'subscription' in args ? args.subscription : args;
      const paymentId = 'paymentId' in args ? args.paymentId : undefined;
      const confirmation = 'confirmation' in args ? args.confirmation : undefined;
      const reason = 'reason' in args ? args.reason : undefined;

      const admin = getAuth().currentUser;
      const adminActor = admin
        ? {
            uid: admin.uid,
            role: "admin" as const,
            name: admin.displayName || "Admin",
          }
        : { uid: "admin", role: "admin" as const, name: "Admin" };

      await subscriptionService.approveSubscription(subscription, {
        adminActor,
        paymentId,
        confirmation,
        reason,
      });

      return subscription;
    },
    onSuccess: (subscription) => {
      invalidateSubscriptionLists(queryClient, subscription);
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.kitchen.base });
      queryClient.invalidateQueries({ queryKey: queryKeys.delivery.base });
      queryClient.invalidateQueries({ queryKey: ["payments"] });
      toast.success("Subscription approved and activated.");
    },
    onError: (err: unknown) => {
      toast.error((err as Error).message || "Failed to approve subscription.");
    },
  });
}

// ── Admin: reject a pending/draft subscription ──────────────────────────────────
export function useRejectSubscription() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      subscription,
      reason,
    }: {
      subscription: Subscription;
      reason?: string;
    }) => {
      await subscriptionService.rejectSubscription(subscription);

      const admin = getAuth().currentUser;
      if (admin) {
        await auditRepository.logAction(
          "subscription_rejected",
          admin.uid,
          "admin",
          admin.displayName || "Admin",
          subscription.id,
          "subscription",
          { reason: reason ?? null },
        );
      }

      notifySubscriptionRejected(
        subscription.customerId,
        subscription.id,
        reason,
      ).catch((err) =>
        console.error("[useRejectSubscription] notification failed:", err),
      );

      return subscription;
    },
    onSuccess: (subscription) => {
      invalidateSubscriptionLists(queryClient, subscription);
      toast.success("Subscription rejected. Customer has been notified.");
    },
    onError: (err: unknown) => {
      toast.error((err as Error).message || "Failed to reject subscription.");
    },
  });
}

// ── Admin: pause an active subscription ──────────────────────────────────────────
export function usePauseSubscription() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      subscription,
      shouldPauseNow = true,
      pauseStartDate,
      pauseEndDate,
    }: {
      subscription: Subscription;
      shouldPauseNow?: boolean;
      pauseStartDate?: string | null;
      pauseEndDate?: string | null;
    }) => {
      const admin = getAuth().currentUser;
      const adminActor = admin
        ? { uid: admin.uid, role: "admin", fullName: admin.displayName || "Admin" }
        : undefined;

      await subscriptionService.pauseSubscription(
        subscription,
        shouldPauseNow,
        pauseStartDate,
        pauseEndDate,
        adminActor,
      );

      if (admin) {
        await auditRepository.logAction(
          "subscription_paused",
          admin.uid,
          "admin",
          admin.displayName || "Admin",
          subscription.id,
          "subscription",
        );
      }

      notifySubscriptionPaused(subscription.customerId, subscription.id).catch(
        (err) =>
          console.error("[usePauseSubscription] notification failed:", err),
      );

      return subscription;
    },
    onSuccess: (subscription) => {
      invalidateSubscriptionLists(queryClient, subscription);
      toast.success("Subscription paused.");
    },
    onError: (err: unknown) => {
      toast.error((err as Error).message || "Failed to pause subscription.");
    },
  });
}

// ── Admin: resume a paused subscription ──────────────────────────────────────────
export function useResumeSubscription() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (subscription: Subscription) => {
      await subscriptionService.resumeSubscription(subscription);

      const admin = getAuth().currentUser;
      if (admin) {
        await auditRepository.logAction(
          "subscription_resumed",
          admin.uid,
          "admin",
          admin.displayName || "Admin",
          subscription.id,
          "subscription",
        );
      }

      notifySubscriptionResumed(
        subscription.customerId,
        subscription.id,
      ).catch((err: unknown) =>
        console.error("[useResumeSubscription] notification failed:", err),
      );

      return subscription;
    },
    onSuccess: (subscription) => {
      invalidateSubscriptionLists(queryClient, subscription);
      toast.success("Subscription resumed.");
    },
    onError: (err: unknown) => {
      toast.error((err as Error).message || "Failed to resume subscription.");
    },
  });
}

// ── Admin: update delivery partner on a subscription ────────────────────────────
export function useUpdateDeliveryPartner() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      subscriptionId,
      deliveryPartnerId,
    }: {
      subscriptionId: string;
      deliveryPartnerId: string | null;
    }) => {
      // Validate the delivery partner before saving
      if (deliveryPartnerId) {
        const partner = await userRepository.getById(deliveryPartnerId);
        if (!partner) {
          throw new Error("Delivery partner not found.");
        }
        if (partner.role !== "delivery_partner") {
          throw new Error("Selected user is not a delivery partner.");
        }
        if (!partner.isActive) {
          throw new Error(
            "This delivery partner is inactive. Please select an active partner.",
          );
        }
      }

      await subscriptionRepository.update(subscriptionId, {
        deliveryPartnerId: deliveryPartnerId,
      } as Partial<Subscription>);

      // Propagate new delivery partner to today's open orders for this subscription
      try {
        const { orderRepository } = await import(
          "@/shared/services/firestore/orderRepository"
        );
        const { getTodayInTimezone } = await import("@/shared/lib/date");
        const today = getTodayInTimezone();
        const orders = await orderRepository.getBySubscriptionId(subscriptionId);
        const openStatuses = [
          "scheduled",
          "preparing",
          "packing",
          "packed",
          "ready_for_pickup",
        ];
        const todayOpenOrders = orders.filter(
          (o) => o.date >= today && openStatuses.includes(o.status),
        );
        const { userRepository } = await import(
          "@/shared/services/firestore/userRepository"
        );
        const partnerProfile = deliveryPartnerId
          ? await userRepository.getById(deliveryPartnerId).catch(() => null)
          : null;
        for (const order of todayOpenOrders) {
          await orderRepository.update(order.id, {
            deliveryPartnerId: deliveryPartnerId,
            driverName: partnerProfile?.fullName ?? null,
            driverPhone: partnerProfile?.phone ?? null,
          });
        }
      } catch (orderErr) {
        console.warn("[useUpdateDeliveryPartner] Order partner update skipped:", orderErr);
      }

      const admin = getAuth().currentUser;
      if (admin) {
        await auditRepository.logAction(
          "subscription_delivery_partner_updated",
          admin.uid,
          "admin",
          admin.displayName || "Admin",
          subscriptionId,
          "subscription",
          { deliveryPartnerId },
        );
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["subscriptions", "admin"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.subscriptions.all });
      queryClient.invalidateQueries({ queryKey: ["subscriptions"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.delivery.base });
      toast.success("Delivery partner updated and assigned to open deliveries.");
    },
    onError: (err: unknown) => {
      toast.error(
        (err as Error).message || "Failed to update delivery partner.",
      );
    },
  });
}

// ── Admin: set negotiated pricing for a subscription ────────────────────────
export function useSetNegotiatedPricing() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      subscriptionId,
      negotiatedPricing,
    }: {
      subscriptionId: string;
      negotiatedPricing: any;
    }) => {
      // Validate pricing matrix shape before writing
      const requiredKeys = [
        "breakfast",
        "lunch",
        "dinner",
        "breakfast_lunch",
        "lunch_dinner",
        "breakfast_dinner",
        "breakfast_lunch_dinner",
      ];
      for (const key of requiredKeys) {
        const val = (negotiatedPricing as any)[key];
        if (
          val === undefined ||
          typeof val !== "number" ||
          !Number.isFinite(val) ||
          val < 0
        ) {
          throw new Error(`Invalid negotiated price for ${key}: ${val}`);
        }
      }

      await subscriptionRepository.setNegotiatedPricing(
        subscriptionId,
        negotiatedPricing,
      );

      const admin = getAuth().currentUser;
      if (admin) {
        await auditRepository.logAction(
          "negotiated_pricing_set",
          admin.uid,
          "admin",
          admin.displayName || "Admin",
          subscriptionId,
          "subscription",
          { negotiatedPricing },
        );
      }
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.subscriptions.detail(variables.subscriptionId),
      });
      queryClient.invalidateQueries({ queryKey: ["subscriptions", "admin"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.subscriptions.all });
      toast.success("Negotiated pricing saved.");
    },
    onError: (err: unknown) => {
      toast.error((err as Error).message || "Failed to save negotiated pricing.");
    },
  });
}

// ── Admin: remove negotiated pricing override ───────────────────────────────
export function useRemoveNegotiatedPricing() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (subscriptionId: string) => {
      await subscriptionRepository.removeNegotiatedPricing(subscriptionId);

      const admin = getAuth().currentUser;
      if (admin) {
        await auditRepository.logAction(
          "negotiated_pricing_removed",
          admin.uid,
          "admin",
          admin.displayName || "Admin",
          subscriptionId,
          "subscription",
        );
      }
    },
    onSuccess: (_, subscriptionId) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.subscriptions.detail(subscriptionId),
      });
      queryClient.invalidateQueries({ queryKey: ["subscriptions", "admin"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.subscriptions.all });
      toast.success("Negotiated pricing removed.");
    },
    onError: (err: unknown) => {
      toast.error(
        (err as Error).message || "Failed to remove negotiated pricing.",
      );
    },
  });
}

// ── Admin: change subscription plan ──────────────────────────────────────────
export function useChangeSubscriptionPlan() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: {
      subscriptionId: string;
      newPlanId: string;
      newMealPreferences?: MealPreference[];
    }) => {
      const admin = getAuth().currentUser;
      if (!admin) {
        throw new Error("Unauthorized: Admin authentication required.");
      }
      await subscriptionService.changeSubscriptionPlan({
        subscriptionId: params.subscriptionId,
        newPlanId: params.newPlanId,
        newMealPreferences: params.newMealPreferences,
        adminActor: {
          uid: admin.uid,
          role: "admin",
          fullName: admin.displayName || "Admin",
        },
      });
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.subscriptions.detail(variables.subscriptionId),
      });
      queryClient.invalidateQueries({ queryKey: ["subscriptions"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["orderHistory"] });
      queryClient.invalidateQueries({ queryKey: ["auditLogs"] });
      toast.success("Subscription plan updated successfully.");
    },
    onError: (err: unknown) => {
      toast.error((err as Error).message || "Failed to change subscription plan.");
    },
  });
}

// ── Admin: create subscription for customer (Phase E3) ───────────────────────
export function useAdminCreateSubscription() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: AdminCreateSubscriptionInput) => {
      const user = getAuth().currentUser;
      const adminActor = {
        uid: user?.uid || "admin",
        role: "admin",
        fullName: user?.displayName || "Admin User",
      };
      return subscriptionService.createSubscriptionByAdmin(adminActor, params);
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["subscriptions", "customer", variables.customerId],
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.subscriptions.all });
      queryClient.invalidateQueries({ queryKey: ["subscriptions", "admin"] });
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "customers"] });
      toast.success("Subscription created successfully.");
    },
    onError: (err: unknown) => {
      toast.error(
        (err as Error).message || "Failed to create subscription for customer.",
      );
    },
  });
}
