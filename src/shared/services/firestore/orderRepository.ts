import { Timestamp } from "firebase/firestore";
import { db } from "@/shared/lib/firebase";
import { auth } from "@/shared/lib/firebase";
import type {
  Order,
  OrderStatus,
  MealType,
  OrderWorkflowHistory,
} from "@/shared/types";
import { BaseRepository, createConverter } from "./BaseRepository";
import {
  collection,
  query,
  where,
  orderBy,
  getDocs,
  onSnapshot,
  doc,
  runTransaction,
  serverTimestamp,
  type Unsubscribe,
  limit,
  startAfter,
  QueryDocumentSnapshot,
  QueryConstraint,
} from "firebase/firestore";
/**
 * Persistence schema for documents stored under `orders/{orderId}/workflowHistory`.
 * In Firestore persistence, status transition fields are stored as `fromStatus` and `toStatus`.
 */
interface PersistedWorkflowHistoryDoc {
  fromStatus: OrderStatus;
  toStatus: OrderStatus;
  changedBy: string;
  changedAt: Timestamp;
  notes?: string | null;
}

/**
 * Maps a Firestore document snapshot from `orders/{orderId}/workflowHistory`
 * to an `OrderWorkflowHistory` domain object.
 */
export function mapWorkflowHistoryDoc(
  docSnap: QueryDocumentSnapshot,
): OrderWorkflowHistory {
  const data = docSnap.data() as PersistedWorkflowHistoryDoc;
  const historyEntry: OrderWorkflowHistory = {
    id: docSnap.id,
    previousStatus: data.fromStatus,
    newStatus: data.toStatus,
    changedBy: data.changedBy,
    changedAt: data.changedAt,
  };
  if (data.notes) {
    historyEntry.notes = data.notes;
  }
  return historyEntry;
}

/**
 * Client-side repository for the `orders` collection.
 *
 * Kitchen operations read ONLY from this repository — never from `subscriptions`.
 * Delivery and Accounts modules also consume this same repository.
 * The `orders` collection is the single operational source of truth after
 * `generateDailyOrders` runs each morning.
 */
export const ALLOWED_ORDER_TRANSITIONS: Readonly<
  Record<OrderStatus, readonly OrderStatus[]>
> = {
  scheduled: ["preparing", "packing", "packed", "ready_for_pickup", "skipped", "cancelled", "locked"],
  locked: ["preparing", "packing", "packed", "cancelled", "reopened"],
  preparing: ["packing", "packed", "ready_for_pickup", "cancelled"],
  packing: ["packed", "ready_for_pickup", "cancelled"],
  packed: ["ready_for_pickup", "picked_up", "cancelled"],
  ready_for_pickup: ["picked_up", "out_for_delivery", "cancelled"],
  picked_up: ["out_for_delivery", "delivered", "failed_delivery"],
  out_for_delivery: ["delivered", "failed_delivery"],
  failed_delivery: ["out_for_delivery", "returned_delivery", "reopened", "cancelled"],
  reopened: ["scheduled", "preparing", "out_for_delivery", "delivered", "cancelled"],
  delivered: ["closed"],
  returned_delivery: ["closed"],
  skipped: ["closed"],
  cancelled: ["closed"],
  closed: [],
};

class OrderRepository extends BaseRepository<Order> {
  constructor() {
    super(db, "orders", createConverter<Order>());
  }

  /**
   * All orders for a given ISO date string (YYYY-MM-DD).
   * Used by the Kitchen Dashboard and Production Board.
   */
  async getByDate(date: string, kitchenId?: string | null): Promise<Order[]> {
    const constraints: QueryConstraint[] = [where("date", "==", date)];
    if (kitchenId && kitchenId !== "all") {
      constraints.push(where("kitchenId", "==", kitchenId));
    }
    constraints.push(orderBy("mealType", "asc"));
    return this.list(...constraints);
  }

  /**
   * Orders for a date filtered by one or more statuses.
   * Used by status-specific panels on the Kitchen Dashboard.
   */
  async getByDateAndStatus(
    date: string,
    status: OrderStatus,
  ): Promise<Order[]> {
    return this.list(
      where("date", "==", date),
      where("status", "==", status),
      orderBy("mealType", "asc"),
    );
  }

  /**
   * Live real-time subscription to all orders for a given date.
   * Returns an `Unsubscribe` function — call it in the hook's cleanup.
   * Used by the Kitchen Dashboard for live updates without polling.
   */
  subscribeToDayOrders(
    date: string,
    kitchenId: string | null | undefined,
    onNext: (orders: Order[]) => void,
    onError?: (error: Error) => void,
  ) {
    const constraints: QueryConstraint[] = [where("date", "==", date)];
    if (kitchenId && kitchenId !== "all") {
      constraints.push(where("kitchenId", "==", kitchenId));
    }
    return this.subscribeToList(onNext, onError, ...constraints);
  }

  /**
   * All orders for a date filtered by meal type.
   * Used by useBreakfastOrders / useLunchOrders / useDinnerOrders for
   * targeted one-time fetches when the live subscription hasn't hydrated yet.
   */
  async getByDateAndMealType(
    date: string,
    mealType: MealType,
    kitchenId?: string | null,
  ): Promise<Order[]> {
    // NOTE: routeSequence orderBy removed — the field is optional and not
    // currently set during order generation, which caused the composite
    // index requirements to fail. Orders are sorted in memory by the dashboard.
    const constraints: QueryConstraint[] = [
      where("date", "==", date),
      where("mealType", "==", mealType),
    ];
    if (kitchenId && kitchenId !== "all") {
      constraints.push(where("kitchenId", "==", kitchenId));
    }
    return this.list(...constraints);
  }

  /**
   * Check if any orders exist for a given date (optionally scoped to a kitchen).
   * Used to protect published Daily Menus from being mutated after orders are generated.
   */
  async hasOrdersForDate(
    date: string,
    kitchenId?: string | null,
  ): Promise<boolean> {
    const constraints: QueryConstraint[] = [where("date", "==", date)];
    if (kitchenId && kitchenId !== "all") {
      constraints.push(where("kitchenId", "==", kitchenId));
    }
    constraints.push(limit(1));
    const orders = await this.list(...constraints);
    return orders.length > 0;
  }

  /**
   * Retrieves all orders for a specific customer.
   * Used to check if a customer has past orders (e.g., for trial eligibility).
   */
  async getCustomerOrders(customerId: string): Promise<Order[]> {
    return this.list(
      where("customerId", "==", customerId),
      orderBy("date", "desc"),
      limit(100),
    );
  }

  /**
   * Retrieves paginated orders for a specific customer.
   */
  async getCustomerOrdersPaginated(
    customerId: string,
    pageSize: number = 20,
    lastDocSnap?: QueryDocumentSnapshot<Order>,
  ): Promise<{
    orders: Order[];
    lastDoc: QueryDocumentSnapshot<Order> | null;
  }> {
    const constraints: QueryConstraint[] = [
      where("customerId", "==", customerId),
      orderBy("date", "desc"),
      limit(pageSize),
    ];

    if (lastDocSnap) {
      constraints.push(startAfter(lastDocSnap));
    }

    const converter = createConverter<Order>();
    const colRef = collection(db, "orders").withConverter(converter);
    const snapshot = await getDocs(query(colRef, ...constraints));

    const orders = snapshot.docs.map((d) => d.data());
    return {
      orders,
      lastDoc:
        snapshot.docs.length === pageSize
          ? snapshot.docs[snapshot.docs.length - 1]
          : null,
    };
  }

  /**
   * Subscribes to all orders for a specific customer in real-time.
   */
  subscribeToCustomerOrders(
    customerId: string,
    onNext: (orders: Order[]) => void,
    onError?: (error: Error) => void,
  ) {
    return this.subscribeToList(
      onNext,
      onError,
      where("customerId", "==", customerId),
    );
  }

  /**
   * Retrieves all orders for a specific customer on a specific date.
   */
  async getCustomerOrdersByDate(
    customerId: string,
    date: string,
  ): Promise<Order[]> {
    return this.list(
      where("customerId", "==", customerId),
      where("date", "==", date),
    );
  }

  /**
   * Retrieves all orders belonging to a specific subscription.
   * Single-field equality query on subscriptionId uses automatic single-field indexes
   * and never requires composite indexes.
   */
  async getBySubscriptionId(subscriptionId: string): Promise<Order[]> {
    const orders = await this.list(where("subscriptionId", "==", subscriptionId));
    return (orders || []).sort((a, b) =>
      (a.date || "").localeCompare(b.date || ""),
    );
  }

  /**
   * Retrieves all orders for a specific customer within a date range.
   * Includes automatic in-memory fallback if Firestore composite index is missing or building.
   */
  async getCustomerOrdersInRange(
    customerId: string,
    startDate: string,
    endDate: string,
  ): Promise<Order[]> {
    try {
      return await this.list(
        where("customerId", "==", customerId),
        where("date", ">=", startDate),
        where("date", "<=", endDate),
        orderBy("date", "asc"),
      );
    } catch (err: any) {
      if (
        err?.code === "failed-precondition" ||
        (typeof err?.message === "string" &&
          err.message.toLowerCase().includes("index"))
      ) {
        console.warn(
          `[OrderRepository] getCustomerOrdersInRange composite index unavailable, using in-memory filter:`,
          err?.message,
        );
        const docs = await this.list(where("customerId", "==", customerId));
        return (docs || [])
          .filter((o) => o.date && o.date >= startDate && o.date <= endDate)
          .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
      }
      throw err;
    }
  }

  /**
   * Batch create multiple orders. Used by the daily order generation script.
   */
  async batchCreate(orders: Omit<Order, "id">[]): Promise<void> {
    if (!orders.length) return;
    const { writeBatch } = await import("firebase/firestore");
    const BATCH_SIZE = 450;

    for (let i = 0; i < orders.length; i += BATCH_SIZE) {
      const chunk = orders.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);
      for (const orderData of chunk) {
        const orderId = crypto.randomUUID();
        const displayId = `ORD-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
        const ref = doc(this.collectionRef, orderId);
        batch.set(ref, { ...orderData, id: orderId, displayId } as Order);
      }
      await batch.commit();
    }
  }

  /**
   * Live real-time subscription scoped to a single meal type.
   * The Production Board mounts three of these (one per section) so a status
   * update on a breakfast order invalidates only the breakfast cache — not
   * lunch or dinner — avoiding unnecessary re-renders for unaffected sections.
   */
  subscribeToDayMealTypeOrders(
    date: string,
    mealType: MealType,
    onNext: (orders: Order[]) => void,
    onError?: (error: Error) => void,
  ) {
    return this.subscribeToList(
      onNext,
      onError,
      where("date", "==", date),
      where("mealType", "==", mealType),
    );
  }

  /**
   * Retrieves the workflow history for a specific order.
   */
  async getWorkflowHistory(orderId: string): Promise<OrderWorkflowHistory[]> {
    const historyRef = collection(db, "orders", orderId, "workflowHistory");
    const q = query(historyRef, orderBy("changedAt", "desc"));
    const snapshot = await getDocs(q);
    return snapshot.docs.map(mapWorkflowHistoryDoc);
  }

  /**
   * Subscribes to the workflow history for a specific order.
   */
  subscribeWorkflowHistory(
    orderId: string,
    onNext: (history: OrderWorkflowHistory[]) => void,
    onError?: (error: Error) => void,
  ): Unsubscribe {
    const historyRef = collection(db, "orders", orderId, "workflowHistory");
    const q = query(historyRef, orderBy("changedAt", "desc"));
    return onSnapshot(
      q,
      (snapshot) => {
        onNext(snapshot.docs.map(mapWorkflowHistoryDoc));
      },
      onError,
    );
  }

  /**
   * Advances the workflow status of an order via Cloud Function.
   */
  async updateWorkflow(
    orderId: string,
    newStatus: string,
    notes?: string,
    options?: { adminOverrideReason?: string },
  ): Promise<void> {
    if (!orderId) throw new Error("Order ID is required");
    const validStatuses: ReadonlySet<string> = new Set([
      "scheduled",
      "preparing",
      "packing",
      "packed",
      "ready_for_pickup",
      "picked_up",
      "out_for_delivery",
      "delivered",
      "failed_delivery",
      "returned_delivery",
      "skipped",
      "cancelled",
      "locked",
      "closed",
      "reopened",
    ]);
    if (!validStatuses.has(newStatus)) {
      throw new Error(`Invalid order workflow status: ${newStatus}`);
    }

    const overrideReason = options?.adminOverrideReason?.trim() || "";

    // Phase 7: Client-side workflow update with transition matrix & history tracking
    await runTransaction(db, async (t) => {
      const orderRef = doc(db, "orders", orderId);
      const snap = await t.get(orderRef);
      if (!snap.exists()) throw new Error("Order not found");

      const oldData = snap.data() as Order;
      if (oldData.status !== newStatus) {
        const allowed = ALLOWED_ORDER_TRANSITIONS[oldData.status] || [];
        if (!allowed.includes(newStatus as OrderStatus) && !overrideReason) {
          throw new Error(
            `Cannot transition order ${orderId} from ${oldData.status} to ${newStatus}`,
          );
        }
      }

      const payload: Partial<Order> = {
        status: newStatus as OrderStatus,
        updatedAt: serverTimestamp() as unknown as Timestamp,
      };

      const kitchenStatuses = [
        "scheduled",
        "preparing",
        "packing",
        "packed",
        "ready_for_pickup",
      ];

      if (kitchenStatuses.includes(newStatus)) {
        payload.kitchenStatus =
          newStatus as import("@/shared/types/order.types").KitchenStatus;
      }

      if (newStatus === "out_for_delivery" && !oldData.outForDeliveryAt) {
        payload.outForDeliveryAt = serverTimestamp() as unknown as Timestamp;
      }
      if (newStatus === "delivered" && !oldData.deliveredAt) {
        payload.deliveredAt = serverTimestamp() as unknown as Timestamp;
      }

      t.update(orderRef, payload);

      const historyRef = doc(
        collection(db, "orders", orderId, "workflowHistory"),
      );
      t.set(historyRef, {
        fromStatus: oldData.status,
        toStatus: newStatus,
        notes: overrideReason
          ? `[ADMIN OVERRIDE] ${overrideReason}${notes ? ` — ${notes}` : ""}`
          : notes || null,
        adminOverrideReason: overrideReason || null,
        changedAt: serverTimestamp(),
        changedBy: auth.currentUser?.uid ?? "unknown",
      });
    });
  }
}

export const orderRepository = new OrderRepository();
