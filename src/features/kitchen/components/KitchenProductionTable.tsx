import { useState, useMemo } from "react";
import type { Order } from "@/shared/types";
import type { OrderStatus } from "@/shared/types";
export type KitchenWorkflowStatus = Extract<
  OrderStatus,
  "scheduled" | "packing" | "packed" | "ready_for_pickup" | "cancelled"
>;
import { PremiumCard as Card } from "@/shared/components/ui/PremiumCard";
import { EmptyState } from "@/shared/components/feedback/EmptyState";
import { ChefHat, Search } from "lucide-react";
import { OrderCard } from "@/shared/components/ui/OrderCard";
import { formatAllottedId } from "@/shared/utils/displayId";
import { useTranslation } from "@/shared/i18n/LanguageContext";
import type { TranslationKey } from "@/shared/i18n/locales/en";

interface Props {
  orders: Order[];
  zoneMap: Map<string, string>;
  partnerMap: Map<string, string>;
  customerMap: Map<string, string>;
  onAdvanceStatus: (orderId: string, status: string) => Promise<void>;
  advancingOrders: Set<string>;
}

const UNASSIGNED_AREA_VALUE = "__unassigned__";

export function KitchenProductionTable({
  orders,
  zoneMap,
  partnerMap,
  customerMap,
  onAdvanceStatus,
  advancingOrders,
}: Props) {
  const { t } = useTranslation();
  // Filter States
  const [searchQuery, setSearchQuery] = useState("");
  const [mealFilter, setMealFilter] = useState<
    "all" | "breakfast" | "lunch" | "dinner"
  >("all");
  const [statusFilter, setStatusFilter] = useState<
    "all" | KitchenWorkflowStatus
  >("all");
  const [specialNotesOnly, setSpecialNotesOnly] = useState(false);

  // Extract unique areas and partners for filter dropdowns (based on available orders)
  const uniqueAreas = useMemo(() => {
    const areas = new Set<string>();
    orders.forEach((o) => {
      const area = o.zoneId
        ? zoneMap.get(o.zoneId) || o.zoneId
        : UNASSIGNED_AREA_VALUE;
      areas.add(area);
    });
    return Array.from(areas).sort();
  }, [orders, zoneMap]);

  const [areaFilter, setAreaFilter] = useState<"all" | string>("all");

  // Count of matching orders with special instructions or packing notes
  const specialNotesCount = useMemo(() => {
    return orders.filter((o) => {
      if (o.status === "skipped") return false;
      if (statusFilter !== "all" && o.status !== statusFilter) return false;
      if (statusFilter === "all" && o.status === "cancelled") return false;
      if (mealFilter !== "all" && o.mealType !== mealFilter) return false;

      const area = o.zoneId
        ? zoneMap.get(o.zoneId) || o.zoneId
        : UNASSIGNED_AREA_VALUE;
      if (areaFilter !== "all" && area !== areaFilter) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const customerName = (
          customerMap.get(o.customerId) ||
          formatAllottedId(
            o.customerCode || o.displayId,
            o.customerId,
            "customer",
          )
        ).toLowerCase();
        const idMatch =
          o.displayId?.toLowerCase().includes(q) ||
          o.id.toLowerCase().includes(q);
        if (!customerName.includes(q) && !idMatch) return false;
      }

      return Boolean(o.specialInstructions?.trim() || o.packingNotes?.trim());
    }).length;
  }, [
    orders,
    statusFilter,
    mealFilter,
    areaFilter,
    searchQuery,
    zoneMap,
    customerMap,
  ]);

  // Filter Logic
  const filteredOrders = useMemo(() => {
    return orders
      .filter((o) => {
        if (o.status === "skipped") return false;
        // When a specific status is selected, apply that filter (including 'cancelled').
        // When 'all' is selected, hide cancelled orders — they must be viewed via the Cancelled filter.
        if (statusFilter !== "all" && o.status !== statusFilter) return false;
        if (statusFilter === "all" && o.status === "cancelled") return false;
        // Apply meal type filter against the actual o.mealType field.
        if (mealFilter !== "all" && o.mealType !== mealFilter) return false;

        const area = o.zoneId
          ? zoneMap.get(o.zoneId) || o.zoneId
          : "Unassigned Area";
        if (areaFilter !== "all" && area !== areaFilter) return false;

        if (specialNotesOnly) {
          const hasNotes = Boolean(
            o.specialInstructions?.trim() || o.packingNotes?.trim(),
          );
          if (!hasNotes) return false;
        }

        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const customerName = (
            customerMap.get(o.customerId) ||
            formatAllottedId(o.customerCode || o.displayId, o.customerId, "customer")
          ).toLowerCase();
          const idMatch =
            o.displayId?.toLowerCase().includes(q) ||
            o.id.toLowerCase().includes(q);
          if (!customerName.includes(q) && !idMatch) return false;
        }
        return true;
      })
      .sort((a, b) => {
        // Sort tier 1: Status (scheduled → packing → packed → ready_for_pickup)
        const statusOrder: Record<string, number> = {
          scheduled: 1,
          packing: 2,
          packed: 3,
          ready_for_pickup: 4,
          out_for_delivery: 5,
          delivered: 6,
        };
        const aStat = statusOrder[a.status] || 99;
        const bStat = statusOrder[b.status] || 99;
        if (aStat !== bStat) return aStat - bStat;

        // Sort tier 2: Order type — subscription before one_time (more critical to handle first)
        const sourceOrder: Record<string, number> = {
          subscription: 1,
          one_time: 2,
        };
        const aSrc = sourceOrder[a.source] ?? 99;
        const bSrc = sourceOrder[b.source] ?? 99;
        if (aSrc !== bSrc) return aSrc - bSrc;

        // Sort tier 3: Customer name alphabetically
        const aName = customerMap.get(a.customerId) || "";
        const bName = customerMap.get(b.customerId) || "";
        return aName.localeCompare(bName);
      });
  }, [
    orders,
    mealFilter,
    statusFilter,
    areaFilter,
    specialNotesOnly,
    searchQuery,
    zoneMap,
    customerMap,
  ]);

  return (
    <Card className="flex flex-col border border-rice-200">
      {/* Filters Bar */}
      <div className="p-4 border-b border-rice-200 bg-rice-25 flex flex-wrap gap-3 items-center">
        {/* Search */}
        <div className="relative flex-1 min-w-[220px]">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500"
          />
          <input
            type="search"
            placeholder={t("kitchen.searchPlaceholder")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-11 sm:h-9 pl-9 pr-3 rounded-lg border border-rice-300 bg-white text-sm focus:ring-2 focus:ring-leaf-500 outline-none"
          />
        </div>

        {/* Meal Filter Pills */}
        <div className="flex gap-2 items-center flex-wrap mr-auto">
          {(["all", "breakfast", "lunch", "dinner"] as const).map((meal) => (
            <button
              key={meal}
              onClick={() => setMealFilter(meal)}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs tracking-wider font-bold transition-colors uppercase ${mealFilter === meal
                  ? "bg-ink-900 text-white"
                  : "bg-surface-2 text-ink-500 border border-border hover:bg-surface-3"
                }`}
            >
              {meal === "all" ? t("common.all") : t(`meal.${meal}` as TranslationKey)}
            </button>
          ))}
        </div>

        {/* Special Notes Only Toggle */}
        <button
          type="button"
          onClick={() => setSpecialNotesOnly((prev) => !prev)}
          className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs tracking-wider font-bold transition-all flex items-center gap-1.5 border uppercase ${specialNotesOnly
              ? "bg-amber-600 text-white border-amber-700 shadow-sm"
              : "bg-surface-2 text-ink-600 border-border hover:bg-surface-3"
            }`}
          title={
            specialNotesOnly
              ? t("kitchen.disableSpecialNotesTitle")
              : t("kitchen.enableSpecialNotesTitle")
          }
        >
          <span>⚠️ {t("kitchen.specialNotesOnly")}</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${specialNotesOnly
                ? "bg-amber-800 text-white"
                : "bg-rice-200 text-ink-700"
              }`}
          >
            {specialNotesCount}
          </span>
        </button>

        {/* Status Filter */}
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as any)}
          className="h-11 sm:h-9 px-3 rounded-lg border border-rice-300 bg-white text-sm focus:ring-2 focus:ring-leaf-500 outline-none w-full sm:w-auto"
        >
          <option value="all">{t("kitchen.allStatuses")}</option>
          <option value="scheduled">{t("status.scheduled")}</option>
          <option value="packing">{t("status.packing")}</option>
          <option value="packed">{t("status.packed")}</option>
          <option value="ready_for_pickup">{t("status.ready_for_pickup")}</option>
          <option value="cancelled">{t("status.cancelled")}</option>
        </select>

        {/* Area Filter */}
        <select
          value={areaFilter}
          onChange={(e) => setAreaFilter(e.target.value)}
          className="h-11 sm:h-9 px-3 rounded-lg border border-rice-300 bg-white text-sm focus:ring-2 focus:ring-leaf-500 outline-none w-full sm:w-auto"
        >
          <option value="all">{t("kitchen.allAreas")}</option>
          {uniqueAreas.map((area) => (
            <option key={area} value={area}>
              {area === UNASSIGNED_AREA_VALUE ? t("kitchen.unassignedArea") : area}
            </option>
          ))}
        </select>
      </div>

      {/* Grid */}
      <div className="p-4 bg-background min-h-[400px]">
        {filteredOrders.length === 0 ? (
          <EmptyState
            icon={<ChefHat size={40} className="text-primary/40" />}
            title={specialNotesOnly ? t("kitchen.noSpecialNotes") : t("kitchen.noOrdersFound")}
            description={
              specialNotesOnly
                ? t("kitchen.noSpecialNotesDesc")
                : t("kitchen.noOrdersDesc")
            }
            action={
              specialNotesOnly ? (
                <button
                  type="button"
                  onClick={() => setSpecialNotesOnly(false)}
                  className="px-3.5 py-1.5 text-xs font-bold text-amber-900 bg-amber-100 border border-amber-300 rounded-lg hover:bg-amber-200 transition-colors"
                >
                  {t("kitchen.clearSpecialNotes")}
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {filteredOrders.map((order) => {
              const customerName =
                order.customerName ||
                customerMap.get(order.customerId) ||
                formatAllottedId(
                  order.customerCode || order.displayId,
                  order.customerId,
                  "customer",
                );
              const area = order.zoneId
                ? zoneMap.get(order.zoneId) || order.zoneId
                : undefined;
              const partner = order.deliveryPartnerId
                ? order.driverName ||
                partnerMap.get(order.deliveryPartnerId) ||
                formatAllottedId(
                  undefined,
                  order.deliveryPartnerId,
                  "delivery_partner",
                )
                : undefined;
              const plan =
                order.source === "subscription" ? order.planTier : t("kitchen.oneTime");

              return (
                <OrderCard
                  key={order.id}
                  order={order}
                  variant="kitchen"
                  customer={{
                    fullName: customerName,
                    displayId: order.customerCode,
                  }}
                  partnerName={partner}
                  zoneName={area}
                  planName={
                    plan
                      ? plan.charAt(0).toUpperCase() + plan.slice(1)
                      : undefined
                  }
                  onStatusChange={async (id, st) => {
                    await onAdvanceStatus(id, st);
                  }}
                  isAdvancing={advancingOrders.has(order.id)}
                />
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}
