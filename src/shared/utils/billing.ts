import type { Subscription, Order, MealPlanPricing } from "@/shared/types";
import { toPaise, fromPaise } from "@/shared/utils/currency";

export function calculateAccruedBill(
  orders: Order[],
  subscription: Subscription,
): number {
  if (!subscription) return 0;

  // Chargeable statuses include: preparing, packing, packed, ready_for_pickup, picked_up, out_for_delivery, delivered.
  // We exclude statuses where the meal was not produced or not successfully delivered to the point of being billable.
  const excludedStatuses = [
    "scheduled",
    "skipped",
    "cancelled",
    "failed_delivery",
    "returned_delivery",
  ];
  const subOrders = orders.filter(
    (o) =>
      o.subscriptionId === subscription.id &&
      !excludedStatuses.includes(o.status),
  );

  // Separate standard subscription orders from add-on orders
  const standardOrders = subOrders.filter((o) => !o.isAddon);
  const addonOrders = subOrders.filter((o) => o.isAddon);

  let addonTotalPaise = 0;
  for (const ao of addonOrders) {
    addonTotalPaise += toPaise(ao.price || 0);
  }

  // Group standard orders by date, and prevent duplicate charging for the same meal/date
  const groupedOrders: Record<string, Set<string>> = {};
  const dateMaxQuantity: Record<string, number> = {};
  for (const order of standardOrders) {
    if (!groupedOrders[order.date]) {
      groupedOrders[order.date] = new Set<string>();
    }
    groupedOrders[order.date].add(order.mealType);
    const qty = typeof order.mealQuantity === "number" && order.mealQuantity > 0
      ? order.mealQuantity
      : (subscription.quantity || 1);
    dateMaxQuantity[order.date] = Math.max(dateMaxQuantity[order.date] || 0, qty);
  }

  let standardTotalPaise = 0;

  for (const date in groupedOrders) {
    const mealTypes = Array.from(groupedOrders[date]);

    // Sort meal types to match pricing matrix keys (breakfast -> lunch -> dinner)
    const sortedMeals = [];
    if (mealTypes.includes("breakfast")) sortedMeals.push("breakfast");
    if (mealTypes.includes("lunch")) sortedMeals.push("lunch");
    if (mealTypes.includes("dinner")) sortedMeals.push("dinner");

    const key = sortedMeals.join("_") as keyof MealPlanPricing;

    const negotiated = (subscription as any).negotiatedPricing;
    const matrix = subscription.pricingMatrixSnapshot;

    let dailyCharge = 0;
    if (negotiated && negotiated[key] !== undefined) {
      dailyCharge = negotiated[key];
    } else if (matrix && matrix[key] !== undefined) {
      dailyCharge = matrix[key];
    } else {
      // Legacy fallback: sum up the individual order prices
      const uniqueOrders = [];
      const seenMeals = new Set<string>();
      for (const order of standardOrders) {
        if (order.date === date && !seenMeals.has(order.mealType)) {
          seenMeals.add(order.mealType);
          uniqueOrders.push(order);
        }
      }
      dailyCharge = uniqueOrders.reduce(
        (sum, order) => sum + (order.price || 0),
        0,
      );
    }

    const effectiveQty = dateMaxQuantity[date] || subscription.quantity || 1;
    standardTotalPaise += toPaise(dailyCharge) * effectiveQty;
  }

  return fromPaise(standardTotalPaise + addonTotalPaise);
}
