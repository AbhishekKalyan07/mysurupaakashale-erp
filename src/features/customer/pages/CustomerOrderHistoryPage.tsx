import { useMemo } from "react";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { useCustomerOrderHistoryPaginated } from "../hooks/useMySubscription";
import { LoadingScreen } from "@/shared/components/feedback/LoadingScreen";
import { ErrorState } from "@/shared/components/feedback/ErrorState";
import { EmptyState } from "@/shared/components/feedback/EmptyState";
import { PremiumCard as Card } from "@/shared/components/ui/PremiumCard";
import { StatusChip } from "@/shared/components/ui/StatusChip";
import { MealBadge } from "@/shared/components/ui/MealBadge";
import { PackageOpen, Clock, Calendar, ChevronLeft } from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { Order } from "@/shared/types";
import { getCachedDateTimeFormatter } from "@/shared/lib/date";
import { APP_CONFIG } from "@/shared/config/appConfig";
import { GetAppInlineCard } from "../components/GetAppModal";
import { useTranslation } from "@/shared/i18n/useTranslation";

export function CustomerOrderHistoryPage() {
  const { t, locale } = useTranslation();
  const { firebaseUser } = useAuth();
  const navigate = useNavigate();
  const {
    data,
    isLoading,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useCustomerOrderHistoryPaginated(firebaseUser?.uid);

  const orders = useMemo(() => {
    if (!data) return [];
    return data.pages.flatMap((page) => page.orders);
  }, [data]);

  // Group orders by date (orders are already sorted descending by date from the hook)
  const groupedOrders = useMemo(() => {
    if (!orders) return {};
    const groups: Record<string, Order[]> = {};
    for (const order of orders) {
      if (!groups[order.date]) {
        groups[order.date] = [];
      }
      groups[order.date].push(order);
    }
    // Sort meals within the date (breakfast -> lunch -> dinner)
    const mealSortOrder: Record<string, number> = {
      breakfast: 1,
      lunch: 2,
      dinner: 3,
    };
    for (const date in groups) {
      groups[date].sort(
        (a, b) =>
          (mealSortOrder[a.mealType] || 99) - (mealSortOrder[b.mealType] || 99),
      );
    }
    return groups;
  }, [orders]);

  if (isLoading) return <LoadingScreen />;

  if (error) {
    return (
      <ErrorState
        title={t("customer.failedLoadOrdersTitle")}
        description={t("customer.failedLoadOrdersDesc")}
        onRetry={() => refetch()}
      />
    );
  }

  const groupKeys = Object.keys(groupedOrders).sort(
    (a, b) => new Date(b).getTime() - new Date(a).getTime(),
  );

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      <div className="mb-6 flex items-center gap-3">
        <button
          aria-label={t("common.back")}
          onClick={() => navigate(-1)}
          className="w-10 h-10 flex items-center justify-center rounded-full bg-surface-2 text-text-muted hover:bg-surface-3 transition-colors"
        >
          <ChevronLeft size={20} />
        </button>
        <div>
          <span className="text-xs uppercase font-sans tracking-widest text-ink-500 font-semibold">
            {t("customer.myAccount")}
          </span>
          <h1 className="text-2xl sm:text-3xl font-display font-bold text-ink-900 mt-0.5">
            {t("customer.orderHistory")}
          </h1>
        </div>
      </div>

      {orders && orders.length > 0 && (
        <div className="mb-6 sm:mb-8 grid grid-cols-3 gap-2 sm:gap-4">
          <div className="bg-surface-1 rounded-xl p-2.5 sm:p-4 border border-border text-center">
            <div className="text-xl sm:text-2xl font-bold font-mono text-text">{orders.length}</div>
            <div className="text-[10px] sm:text-xs font-semibold text-text-muted uppercase tracking-tight sm:tracking-wider mt-1 truncate">
              {t("customer.loadedOrders")}
            </div>
          </div>
          <div className="bg-success/10 rounded-xl p-2.5 sm:p-4 border border-success/20 text-center">
            <div className="text-xl sm:text-2xl font-bold font-mono text-success">
              {orders.filter((o) => o.status === "delivered").length}
            </div>
            <div className="text-[10px] sm:text-xs font-semibold text-success/80 uppercase tracking-tight sm:tracking-wider mt-1 truncate">
              {t("status.delivered")}
            </div>
          </div>
          <div className="bg-danger/10 rounded-xl p-2.5 sm:p-4 border border-danger/20 text-center">
            <div className="text-xl sm:text-2xl font-bold font-mono text-danger">
              {
                orders.filter(
                  (o) => o.status === "cancelled" || o.status === "skipped",
                ).length
              }
            </div>
            <div className="text-[10px] sm:text-xs font-semibold text-danger/80 uppercase tracking-tight sm:tracking-wider mt-1 truncate">
              {t("status.cancelled")}
            </div>
          </div>
        </div>
      )}

      {/* Get App — always visible after stats / before order list */}
      <GetAppInlineCard className="mb-6" />

      {groupKeys.length === 0 ? (
        <div className="py-12">
          <EmptyState
            icon={<PackageOpen size={40} className="text-ink-500" />}
            title={t("customer.noPastOrders")}
            description={t("customer.noPastOrdersDesc")}
          />
        </div>
      ) : (
        <>
          <div className="space-y-8">
            {groupKeys.map((date) => {
              const dayOrders = groupedOrders[date];
              // Format date nicely
              const [y, m, d] = date.split("-").map(Number);
              const dateObj = new Date(Date.UTC(y, m - 1, d, 6, 30));
              const formattedDate = isNaN(dateObj.getTime())
                ? date
                : getCachedDateTimeFormatter(locale, {
                    weekday: "long",
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                    timeZone: APP_CONFIG.timezone,
                  }).format(dateObj);

              return (
                <div key={date} className="space-y-3">
                  <h2 className="text-sm font-bold uppercase tracking-widest text-ink-500 flex items-center gap-2 border-b border-rice-300 pb-2">
                    <Calendar size={16} /> {formattedDate}
                  </h2>

                  <div className="grid gap-4 sm:grid-cols-2">
                    {dayOrders.map((order) => {
                      const isTerminal = [
                        "delivered",
                        "failed_delivery",
                        "returned_delivery",
                        "cancelled",
                        "skipped",
                        "locked",
                        "closed",
                      ].includes(order.status);

                      return (
                        <Card
                          key={order.id}
                          className={`p-4 transition-all duration-200 border-rice-300 ${!isTerminal ? "bg-white" : "bg-surface-1/50 opacity-90"}`}
                        >
                          <div className="flex justify-between items-start mb-3">
                            <MealBadge
                              mealType={order.mealType}
                              compact={false}
                            />
                            <StatusChip status={order.status} size="sm" />
                          </div>

                          <div className="space-y-1.5 text-sm font-sans mt-3 border-t border-rice-200 pt-3">
                            <div className="flex justify-between text-ink-600">
                              <span className="font-medium text-xs">
                                {t("common.items")}:
                              </span>
                              <span
                                className="font-bold text-ink-900 text-xs truncate max-w-[60%] text-right"
                                title={
                                  order.itemsLabel ||
                                  order.mealName ||
                                  t("customer.standardMeal")
                                }
                              >
                                {order.itemsLabel ||
                                  order.mealName ||
                                  t("customer.standardMeal")}
                              </span>
                            </div>
                            <div className="flex justify-between text-ink-600">
                              <span className="font-medium text-xs">
                                {t("customer.quantityLabel")}:
                              </span>
                              <span className="font-bold text-ink-900 text-xs">
                                {order.mealQuantity || 1}
                              </span>
                            </div>
                            {order.deliveryWindow && (
                              <div className="flex justify-between text-ink-600">
                                <span className="font-medium text-xs flex items-center gap-1">
                                  <Clock size={12} /> {t("customer.windowLabel")}:
                                </span>
                                <span className="text-xs">
                                  {order.deliveryWindow.start}–
                                  {order.deliveryWindow.end}
                                </span>
                              </div>
                            )}
                            {order.deliveryResult &&
                              order.status === "failed_delivery" && (
                                <div className="bg-danger/10 p-2 rounded-lg mt-2 text-danger text-xs font-medium">
                                  {t("customer.failedLabel", {
                                    reason: order.deliveryResult.reasonCode.replaceAll(
                                      "_",
                                      " ",
                                    ),
                                  })}
                                </div>
                              )}
                          </div>
                        </Card>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {hasNextPage && (
            <div className="flex justify-center mt-8">
              <button
                aria-label={t("common.loadMore")}
                onClick={() => fetchNextPage()}
                disabled={isFetchingNextPage}
                className="px-6 py-2 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-semibold rounded-full border border-emerald-200 transition-colors flex items-center justify-center min-w-[140px]"
              >
                {isFetchingNextPage ? (
                  <div className="w-5 h-5 border-2 border-emerald-700/30 border-t-emerald-700 rounded-full animate-spin" />
                ) : (
                  t("customer.loadMore")
                )}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
