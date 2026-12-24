import { useState } from "react";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { usePartnerBoard } from "../hooks/usePartnerBoard";
import { getTodayInTimezone, getCachedDateTimeFormatter } from "@/shared/lib/date";
import { Truck, AlertCircle, MapPin } from "lucide-react";
import { StaffAttendanceCard } from "@/features/hr/components/StaffAttendanceCard";
import { DashboardCardsSkeleton } from "@/shared/components/feedback/SkeletonLoader";
import { EmptyState } from "@/shared/components/feedback/EmptyState";
import { DeliveryPartnerTable } from "../components/DeliveryPartnerTable";
import { useReferenceData } from "@/shared/hooks/useReferenceData";
import { PremiumButton as Button } from "@/shared/components/ui/PremiumButton";
import { APP_CONFIG } from "@/shared/config/appConfig";
import type { OrderStatus } from "@/shared/types";
import { extractErrorMessage } from "@/shared/utils/errorHandler";
import { useTranslation } from "@/shared/i18n/LanguageContext";
import type { TranslationKey } from "@/shared/i18n/locales/en";

function getDefaultMealType(): string {
  const formatter = getCachedDateTimeFormatter("en-US", {
    timeZone: APP_CONFIG.timezone,
    hour: "numeric",
    hour12: false,
  });
  const hourStr = formatter.format(new Date());
  // Intl.DateTimeFormat can return '24' for midnight when hourCycle is not set properly, parsing safely.
  const hour = parseInt(hourStr.replace(/[^0-9]/g, ""), 10) % 24;

  if (hour < APP_CONFIG.orders.shiftCutoffHours.breakfastEnd) return "breakfast";
  if (hour < APP_CONFIG.orders.shiftCutoffHours.lunchEnd) return "lunch";
  return "dinner";
}

export function DeliveryPartnerPage() {
  const { t } = useTranslation();
  const { firebaseUser, profile, role } = useAuth();
  const today = getTodayInTimezone();
  const [activeMeal, setActiveMeal] = useState<string>(getDefaultMealType());

  const {
    orders,
    sessionStatus,
    allTerminal,
    isLoading,
    error,
    updateMutation,
    completeRouteMutation,
  } = usePartnerBoard(
    firebaseUser?.uid || "",
    today,
    activeMeal,
    role || undefined,
  );
  const { zoneMap } = useReferenceData([], { includePartners: false });

  const assignedZones =
    profile?.role === "delivery_partner" && profile.zoneIds?.length > 0
      ? profile.zoneIds.map((id: string) => zoneMap.get(id) || id).join(", ")
      : t("common.none");

  const uniqueCustomersToday = new Set(orders.map((o) => o.customerId)).size;

  // Customer details are denormalized onto the order document itself.
  // Firestore rules correctly block delivery partners from querying the entire users collection.
  const customerMap = new Map();

  if (isLoading)
    return (
      <div className="p-8">
        <DashboardCardsSkeleton />
      </div>
    );

  if (error) {
    return (
      <div className="max-w-2xl mx-auto p-4">
        <EmptyState
          title={t("delivery.couldNotLoadRoute")}
          description={extractErrorMessage(error, "Could not load route.")}
          icon={<AlertCircle className="text-danger" size={40} />}
        />
      </div>
    );
  }

  const handleAdvance = async (
    orderId: string,
    newStatus: string,
    result?: { reasonCode: string; notes?: string },
  ) => {
    try {
      await updateMutation.mutateAsync({
        orderId,
        newStatus: newStatus as any,
        deliveryResult: result,
      });
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-ink-900 flex items-center gap-2">
          <Truck className="text-leaf-600" />
          {t("delivery.myRoute")}
        </h1>
        <p className="text-sm text-ink-500 font-sans mt-1">
          {t("delivery.routeStats", {
            date: today,
            orders: orders?.length || 0,
            customers: uniqueCustomersToday,
          })}
        </p>
        {profile?.role === "delivery_partner" && (
          <div className="mt-4 p-3.5 bg-primary/10 border border-primary/20 rounded-xl flex items-center gap-3 shadow-sm animate-in fade-in zoom-in-95 duration-300">
            <div className="w-10 h-10 rounded-full bg-primary/20 flex items-center justify-center text-primary shrink-0">
              <MapPin size={20} />
            </div>
            <div>
              <p className="text-xs text-primary/80 font-bold uppercase tracking-wider mb-0.5">
                {t("delivery.assignedZones")}
              </p>
              <p className="text-lg font-display font-bold text-primary-dark">
                {assignedZones}
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-hide">
        {(["breakfast", "lunch", "dinner"] as const).map((meal) => (
          <button
            key={meal}
            onClick={() => setActiveMeal(meal)}
            className={`min-h-[44px] px-4 py-2.5 rounded-full font-bold text-sm flex-shrink-0 transition-colors ${activeMeal === meal
                ? "bg-ink-900 text-white"
                : "bg-surface-2 text-ink-500 border border-border hover:bg-surface-3"
              }`}
          >
            {t("delivery.mealRoute", {
              meal: t(`meal.${meal}` as TranslationKey),
            })}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="bg-surface rounded-xl p-3 border border-border">
          <p className="text-xs text-text-muted font-medium">{t("status.pending")}</p>
          <p className="text-lg font-bold text-text">
            {
              orders.filter(
                (o) =>
                  ![
                    "delivered",
                    "failed_delivery",
                    "returned_delivery",
                    "cancelled",
                    "skipped",
                  ].includes(o.status),
              ).length
            }
          </p>
        </div>
        <div className="bg-success-subtle rounded-xl p-3 border border-success/20">
          <p className="text-xs text-success-dark font-medium">{t("status.delivered")}</p>
          <p className="text-lg font-bold text-success-dark">
            {orders.filter((o) => o.status === "delivered").length}
          </p>
        </div>
        <div className="bg-danger-subtle rounded-xl p-3 border border-danger/20">
          <p className="text-xs text-danger-dark font-medium">
            {t("delivery.failedReturned")}
          </p>
          <p className="text-lg font-bold text-danger-dark">
            {
              orders.filter((o) =>
                ["failed_delivery", "returned_delivery"].includes(o.status),
              ).length
            }
          </p>
        </div>
      </div>

      <StaffAttendanceCard />

      <DeliveryPartnerTable
        orders={orders}
        customerMap={customerMap}
        onAdvance={handleAdvance}
        isAdvancingId={
          updateMutation.isPending
            ? updateMutation.variables?.orderId || null
            : null
        }
        allTerminal={allTerminal}
        isCompletingRoute={completeRouteMutation.isPending}
        onCompleteRoute={() => completeRouteMutation.mutate()}
        sessionStatus={sessionStatus}
        currentDeliveryPartnerId={firebaseUser?.uid || null}
      />

      {(() => {
        const NEXT_STEP_LABEL: Partial<
          Record<string, { label: string; next: OrderStatus }>
        > = {
          ready_for_pickup: { label: t("order.confirmPickup"), next: "picked_up" },
          picked_up: { label: t("order.startDelivery"), next: "out_for_delivery" },
          out_for_delivery: { label: t("order.markDelivered"), next: "delivered" },
        };
        const nextActiveStop = orders.find((o) =>
          Boolean(NEXT_STEP_LABEL[o.status]),
        );
        const nextActiveMeta = nextActiveStop
          ? NEXT_STEP_LABEL[nextActiveStop.status]
          : undefined;
        if (!nextActiveStop || !nextActiveMeta) return null;

        return (
          <div className="sticky bottom-[calc(60px+env(safe-area-inset-bottom,0px)+8px)] lg:bottom-4 z-30 bg-card/95 backdrop-blur-md border border-border-strong rounded-2xl p-3 shadow-lg flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-text-muted">
                {t("delivery.nextActiveStop")}
              </p>
              <p className="text-sm font-bold text-primary truncate">
                {nextActiveStop.customerName || t("delivery.customerName")}
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              className="min-h-[48px] px-4 shrink-0 font-semibold"
              isLoading={
                updateMutation.isPending &&
                updateMutation.variables?.orderId === nextActiveStop.id
              }
              onClick={() => {
                if (
                  nextActiveMeta.next === "delivered" &&
                  !window.confirm(t("order.confirmDeliveredPrompt"))
                ) {
                  return;
                }
                if (
                  nextActiveMeta.next === "picked_up" &&
                  !window.confirm(t("order.confirmPickupPrompt"))
                ) {
                  return;
                }
                handleAdvance(nextActiveStop.id!, nextActiveMeta.next);
              }}
            >
              {nextActiveMeta.label}
            </Button>
          </div>
        );
      })()}
    </div>
  );
}
