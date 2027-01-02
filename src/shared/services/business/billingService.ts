import {
  Timestamp,
  doc,
  getDoc,
  serverTimestamp,
  runTransaction,
} from "firebase/firestore";
import { db } from "@/shared/lib/firebase";
import { subscriptionRepository } from "../firestore/subscriptionRepository";

import { orderRepository } from "../firestore/orderRepository";
import { paymentRepository } from "../firestore/paymentRepository";
import {
  getInvoiceCollectedAmount,
  type Invoice,
  type InvoiceLineItem,
  type InvoiceStatus,
  type Order,
  type Subscription,
} from "@/shared/types";
import { pricingService } from "./pricingService";
import { getTodayInTimezone } from "@/shared/lib/date";
import { toPaise, fromPaise } from "@/shared/utils/currency";

function computeNextPeriod(
  currentEnd: string,
  billingCycle: Subscription["billingCycle"],
  holidayDates: Set<string> = new Set(),
): { nextStart: string; nextEnd: string } {
  if (billingCycle === "monthly") {
    const [yearStr, monthStr, dayStr] = currentEnd.split("-");
    const year = parseInt(yearStr, 10);
    const month = parseInt(monthStr, 10);
    const day = parseInt(dayStr, 10);
    const nextStartDate = new Date(Date.UTC(year, month - 1, day + 1));
    const nextStartYear = nextStartDate.getUTCFullYear();
    const nextStartMonth = String(nextStartDate.getUTCMonth() + 1).padStart(2, "0");
    const nextStartDay = String(nextStartDate.getUTCDate()).padStart(2, "0");
    const nextStart = `${nextStartYear}-${nextStartMonth}-${nextStartDay}`;
    const lastDayObj = new Date(Date.UTC(nextStartYear, nextStartDate.getUTCMonth() + 1, 0));
    const nextEndDay = String(lastDayObj.getUTCDate()).padStart(2, "0");
    const nextEnd = `${nextStartYear}-${nextStartMonth}-${nextEndDay}`;
    return { nextStart, nextEnd };
  }

  // Weekly: 7 active delivery days (skipping Sundays and configured holidays)
  const isDeliveryDay = (d: Date): boolean => {
    if (d.getUTCDay() === 0) return false;
    const iso = d.toISOString().split("T")[0];
    return !holidayDates.has(iso);
  };

  const [sy, sm, sd] = currentEnd.split("-").map(Number);
  const d = new Date(Date.UTC(sy, sm - 1, sd));
  let foundStart = false;
  while (!foundStart) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (isDeliveryDay(d)) foundStart = true;
  }
  const nextStart = d.toISOString().split("T")[0];

  const durationDays = 6;
  let daysAdded = 0;
  const e = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  while (daysAdded < durationDays) {
    e.setUTCDate(e.getUTCDate() + 1);
    if (isDeliveryDay(e)) daysAdded++;
  }
  const nextEnd = e.toISOString().split("T")[0];
  return { nextStart, nextEnd };
}

class BillingService {
  /**
   * Process daily billing and auto-renewals.
   * Runs daily to catch subscriptions whose cycle has ended.
   */
  async processDailyBilling(
    today: string,
  ): Promise<{
    success: boolean;
    processed: number;
    errors: number;
    quarantined: number;
  }> {
    let processed = 0;
    let errors = 0;
    let quarantined = 0;

    try {
      const allSubs = await subscriptionRepository.list();

      // Look back up to 30 days relative to today for expired subscriptions to catch any that were missed
      // or marked expired before their invoice could be generated (e.g. from prior failed runs).
      const todayDate = new Date(`${today}T00:00:00Z`);
      const thirtyDaysAgo = new Date(
        todayDate.getTime() - 30 * 24 * 60 * 60 * 1000,
      )
        .toISOString()
        .split("T")[0];

      const subscriptions = allSubs.filter((sub) => {
        if (
          (sub.status === "active" || sub.status === "paused") &&
          sub.endDate &&
          sub.endDate < today
        ) {
          return true;
        }
        // Include recently expired subscriptions that have not yet had their invoice generated
        if (
          sub.status === "expired" &&
          sub.endDate &&
          sub.endDate >= thirtyDaysAgo &&
          sub.lastBilledDate !== sub.endDate
        ) {
          return true;
        }
        // Include cancelled subscriptions that have not yet had their final usage invoiced
        if (
          sub.status === "cancelled" &&
          sub.cancellationDate &&
          sub.lastBilledDate !== sub.cancellationDate
        ) {
          return true;
        }
        return false;
      });

      const holidayDates = new Set<string>();
      try {
        const { holidayRepository } = await import(
          "../firestore/holidayRepository"
        );
        if (typeof holidayRepository.listHolidays === "function") {
          const holidays = await holidayRepository.listHolidays();
          for (const h of holidays || []) {
            if (h?.date && h.status !== "cancelled") {
              holidayDates.add(h.date);
            }
          }
        }
      } catch (holidayErr) {
        console.warn(
          "[BillingService] Failed to load holidays for renewal calendar, continuing with Sunday-only skip:",
          holidayErr,
        );
      }

      for (const sub of subscriptions) {
        try {
          const reason = sub.status === "cancelled" ? "cancelled" : "expired";
          const didProcess = await this.processWithRetry(() =>
            this.processSubscriptionEnd(sub, today, reason, holidayDates),
          );
          if (didProcess) {
            processed++;
          }
        } catch (err: any) {
          console.error(
            `[BillingService] Error processing subscription ${sub.id}:`,
            err,
          );
          errors++;

          try {
            const { failureQueueRepository } = await import(
              "../firestore/failureQueueRepository"
            );
            await failureQueueRepository.logFailure(
              sub.customerId,
              sub.id,
              "billing",
              today,
              `Billing failed: ${err?.message || String(err)}`,
              err?.stack,
            );
            quarantined++;
          } catch (qErr) {
            console.error(
              `[BillingService] Failed to log failure to queue for subscription ${sub.id}:`,
              qErr,
            );
          }
        }
      }
      try {
        await this.reconcileCancelledOrdersForIssuedInvoices({
          actorUid: "system",
        });
      } catch (reconcileErr) {
        console.warn(
          "[BillingService] Cancelled-order invoice reconciliation warning:",
          reconcileErr,
        );
      }
    } catch (err) {
      console.error(
        "[BillingService] Failed to list subscriptions for billing:",
        err,
      );
      return { success: false, processed, errors, quarantined };
    }

    return {
      success: errors === 0 || errors === quarantined,
      processed,
      errors,
      quarantined,
    };
  }

  /**
   * Executes an asynchronous operation with retry logic and exponential backoff.
   * Absorbs transient network glitches or momentary Firestore concurrency contention.
   */
  private async processWithRetry<T>(
    operation: () => Promise<T>,
    maxRetries = 2,
    baseDelayMs = 300,
  ): Promise<T> {
    let lastError: any;
    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      try {
        return await operation();
      } catch (err: any) {
        lastError = err;
        if (attempt <= maxRetries) {
          const delay = baseDelayMs * Math.pow(2, attempt - 1);
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }
    throw lastError;
  }

  /**
   * Retrieves orders for subscription billing using a multi-tiered approach:
   * Tier 1: Query by subscriptionId (uses built-in single-field index, zero composite index requirement)
   * Tier 2: Query by customerId in date range (composite query with automatic in-memory fallback)
   */
  private async getOrdersForSubscription(
    subscription: Subscription,
    effectiveEndDate: string,
    cycleStartDate?: string,
  ) {
    try {
      if (typeof orderRepository.getBySubscriptionId === "function") {
        const subOrders = await orderRepository.getBySubscriptionId(
          subscription.id,
        );
        if (subOrders && subOrders.length > 0) {
          return subOrders;
        }
      }
    } catch (err) {
      console.warn(
        `[BillingService] getBySubscriptionId failed for ${subscription.id}, falling back to range query:`,
        err,
      );
    }

    return await orderRepository.getCustomerOrdersInRange(
      subscription.customerId,
      cycleStartDate || subscription.startDate,
      effectiveEndDate,
    );
  }

  async processSubscriptionEnd(
    subscription: Subscription,
    today: string,
    reason: "expired" | "cancelled" = "expired",
    holidayDates: Set<string> = new Set(),
  ): Promise<boolean> {
    const effectiveEndDate =
      reason === "cancelled"
        ? subscription.cancellationDate || today
        : subscription.cancellationDate || subscription.endDate || today;
    const baseInvoiceId = `inv_${subscription.id}_${effectiveEndDate}`;

    // Determine the authoritative start date for the billing cycle currently being settled.
    // If lastBilledDate is present, the current cycle begins strictly after that prior settlement boundary.
    // Otherwise, the cycle begins at subscription.startDate.
    let cycleStartDate = subscription.startDate;
    if (subscription.lastBilledDate) {
      const [ly, lm, ld] = subscription.lastBilledDate.split("-").map(Number);
      const nextDay = new Date(Date.UTC(ly, lm - 1, ld + 1));
      const nextDayStr = nextDay.toISOString().split("T")[0];
      if (nextDayStr > cycleStartDate) {
        cycleStartDate = nextDayStr;
      }
    }

    // Check if a non-void invoice already exists for this cycle; if voided, advance to a versioned ID
    let invoiceId = baseInvoiceId;
    let invoiceRef = doc(db, "invoices", invoiceId);
    let existingInvSnap = await getDoc(invoiceRef);
    let version = 1;
    while (existingInvSnap.exists()) {
      const invData = existingInvSnap.data() as Partial<Invoice>;
      const invStatus = invData.status as string;
      if (invStatus === "void") {
        version += 1;
        if (version > 20) {
          throw new Error(
            `[BillingService] Exceeded max voided invoice replacement attempts for ${baseInvoiceId}`,
          );
        }
        invoiceId = `${baseInvoiceId}_v${version}`;
        invoiceRef = doc(db, "invoices", invoiceId);
        existingInvSnap = await getDoc(invoiceRef);
        continue;
      }

      // If renewal already processed for this invoice, skip further work
      if (subscription.lastInvoiceId === invoiceId) {
        console.log(`[BillingService] Renewal already processed for subscription ${subscription.id} with invoice ${invoiceId}`);
        return true;
      }

      // Perform settlement/renewal using live subscription state inside the transaction
      await runTransaction(db, async (txn) => {
        const subRef = doc(db, "subscriptions", subscription.id);
        const subSnap = await txn.get(subRef);
        const liveSub = subSnap.exists()
          ? ({ ...subscription, ...subSnap.data(), id: subSnap.id } as Subscription)
          : subscription;

        if (liveSub.lastInvoiceId === invoiceId) {
          return;
        }

        if (reason === "cancelled" || liveSub.status === "cancelled") {
          txn.update(subRef, {
            lastBilledDate: effectiveEndDate,
            lastInvoiceId: invoiceId,
            updatedAt: serverTimestamp() as unknown as Timestamp,
          });
          return;
        }

        if (liveSub.autoRenew !== false) {
          const currentEnd = liveSub.endDate || effectiveEndDate || today;
          const { nextStart, nextEnd } = computeNextPeriod(
            currentEnd,
            liveSub.billingCycle,
            holidayDates,
          );
          txn.update(subRef, {
            startDate: nextStart,
            endDate: nextEnd,
            status: "active",
            lastBilledDate: effectiveEndDate,
            lastInvoiceId: invoiceId,
            updatedAt: serverTimestamp() as unknown as Timestamp,
          });
          console.log(`[BillingService] Auto-renewed (existing ${invStatus} invoice) subscription ${subscription.id}: ${nextStart} to ${nextEnd}`);
        } else {
          txn.update(subRef, {
            status: "expired",
            lastBilledDate: effectiveEndDate,
            lastInvoiceId: invoiceId,
            updatedAt: serverTimestamp() as unknown as Timestamp,
          });
          console.log(`[BillingService] Expired (existing ${invStatus} invoice) subscription ${subscription.id}`);
        }
      });
      // Invoice already exists, no need to create a new one
      return true;
    }

    const customerOrders = await this.getOrdersForSubscription(
      subscription,
      effectiveEndDate,
      cycleStartDate,
    );

    // Under the delivery-first, bill-after-delivery model, only successfully delivered meals are billable.
    // Scheduled, skipped, cancelled, failed_delivery, and returned_delivery meals are excluded.
    const billableOrders = customerOrders.filter(
      (o) =>
        o.subscriptionId === subscription.id &&
        o.status === "delivered" &&
        o.date >= cycleStartDate &&
        o.date <= effectiveEndDate,
    );

    // Collect distinct separate add-on invoice IDs to verify transactionally inside runTransaction()
    const separateAddonInvoiceIds = Array.from(
      new Set(
        billableOrders
          .filter((o) => o.isAddon && o.invoiceId && o.invoiceId !== invoiceId)
          .map((o) => o.invoiceId as string),
      ),
    );

    // Group by date for deterministic per-day aggregation inside transaction
    const ordersByDate = new Map<string, typeof billableOrders>();
    billableOrders.forEach((o) => {
      if (!ordersByDate.has(o.date)) ordersByDate.set(o.date, []);
      ordersByDate.get(o.date)!.push(o);
    });

    const preExcludedOrderIds = customerOrders
      .filter(
        (o) =>
          o.id &&
          o.subscriptionId === subscription.id &&
          !o.isAddon &&
          o.status !== "delivered" &&
          o.date >= cycleStartDate &&
          o.date <= effectiveEndDate,
      )
      .map((o) => o.id as string);

    // 1b. Calculate verified payments for the current billing cycle
    const payments = await paymentRepository.getByCustomerId(
      subscription.customerId,
    );
    const cycleBillingMonth = cycleStartDate.slice(0, 7);
    const seenPaymentIds = new Set<string>();

    const verifiedUsagePayments = payments.filter((p) => {
      // 1. Must match subscription, be verified, and not be a security deposit
      if (
        p.subscriptionId !== subscription.id ||
        p.status !== "verified" ||
        p.purpose === "security_deposit"
      ) {
        return false;
      }

      // 2. Prevent duplicate payment records from double-counting
      if (seenPaymentIds.has(p.id)) {
        return false;
      }

      // 3. If payment is already linked to another invoice, never re-attribute to this invoice
      if (p.invoiceId && p.invoiceId !== invoiceId) {
        return false;
      }

      // 4. If payment is explicitly linked to this cycle's invoice, attribute directly
      if (p.invoiceId && p.invoiceId === invoiceId) {
        seenPaymentIds.add(p.id);
        return true;
      }

      // 5. Scoped cycle attribution without guessing
      let isEligible = false;
      const spansTwoCalendarMonths =
        cycleStartDate.slice(0, 7) !== effectiveEndDate.slice(0, 7);
      if (subscription.billingCycle === "monthly") {
        if (spansTwoCalendarMonths) {
          if (p.paymentDate) {
            isEligible =
              p.paymentDate >= cycleStartDate &&
              p.paymentDate <= effectiveEndDate;
          } else if (p.billingMonth) {
            isEligible = p.billingMonth === cycleBillingMonth;
          } else {
            isEligible = false;
          }
        } else if (p.billingMonth) {
          const isPriorInSameMonth =
            Boolean(p.paymentDate) &&
            p.paymentDate! < cycleStartDate &&
            p.paymentDate!.slice(0, 7) === cycleBillingMonth;
          isEligible =
            p.billingMonth === cycleBillingMonth && !isPriorInSameMonth;
        } else if (p.paymentDate) {
          isEligible =
            p.paymentDate >= cycleStartDate &&
            p.paymentDate <= effectiveEndDate;
        } else {
          isEligible = false; // Do not guess receipts lacking cycle or date attribution
        }
      } else {
        // Weekly or custom cycles: match payments strictly within this cycle window
        if (p.paymentDate) {
          isEligible =
            p.paymentDate >= cycleStartDate &&
            p.paymentDate <= effectiveEndDate;
        } else {
          isEligible = false;
        }
      }

      if (isEligible) {
        seenPaymentIds.add(p.id);
        return true;
      }
      return false;
    });

    const seenDepositIds = new Set<string>();
    const verifiedSecurityDeposits = payments.filter((p) => {
      if (
        p.subscriptionId === subscription.id &&
        p.status === "verified" &&
        p.purpose === "security_deposit"
      ) {
        if (seenDepositIds.has(p.id)) return false;
        seenDepositIds.add(p.id);
        return true;
      }
      return false;
    });
    const paymentsTotal = fromPaise(
      verifiedUsagePayments.reduce((sum, p) => sum + toPaise(p.amount), 0),
    );
    const depositHeld = fromPaise(
      verifiedSecurityDeposits.reduce((sum, p) => sum + toPaise(p.amount), 0),
    );

    let prefix = "INV";
    try {
      const { settingsRepository } = await import(
        "../firestore/settingsRepository"
      );
      const settings = await settingsRepository.getBusinessSettings();
      if (settings?.financials?.invoicePrefix) {
        prefix = settings.financials.invoicePrefix.replace(/[-_]$/, "");
      }
    } catch (settingsErr) {
      console.warn(
        "[BillingService] Failed to load business settings for invoice prefix, using default INV:",
        settingsErr,
      );
    }

    // Start Transaction for Idempotency (allocating sequential invoiceNumber atomically)
    await runTransaction(db, async (txn) => {
      const existingInv = await txn.get(invoiceRef);
      if (existingInv.exists()) {
        console.log(
          `[BillingService] Invoice already exists for subscription ${subscription.id} ending on ${effectiveEndDate}`,
        );
        return; // Idempotent block
      }
      const subRef = doc(db, "subscriptions", subscription.id);
      const subSnap = await txn.get(subRef);
      const liveSub = subSnap.exists()
        ? ({ ...subscription, ...subSnap.data(), id: subSnap.id } as Subscription)
        : subscription;

      const year = getTodayInTimezone("Asia/Kolkata").slice(0, 4);
      const counterRef = doc(db, "settings", "invoiceCounters");
      let hasCounterDoc = false;
      let nextCounterVal = 1;
      const counterSnap = await txn.get(counterRef);
      if (counterSnap?.exists?.()) {
        hasCounterDoc = true;
        const rawVal = counterSnap.data()?.[year];
        if (typeof rawVal === "number" && Number.isInteger(rawVal) && rawVal >= 0) {
          nextCounterVal = rawVal + 1;
        } else if (rawVal !== undefined) {
          throw new Error(
            `[BillingService] Invalid invoice counter value for year ${year}: ${String(rawVal)}`,
          );
        }
      }
      // Initialize or increment sequential counter atomically within the invoice transaction (no random GST fallback)
      hasCounterDoc = true;
      const invoiceNumber = `${prefix}-${year}-${String(nextCounterVal).padStart(5, "0")}`;

      // Verify unlinked payments transactionally so concurrent settlement stamps/excludes them atomically
      const unlinkedPayments = verifiedUsagePayments.filter(
        (p) => !p.invoiceId && p.id,
      );
      const attributedPayments = verifiedUsagePayments.filter((p) =>
        Boolean(p.invoiceId),
      );
      const paymentRefsToStamp: ReturnType<typeof doc>[] = [];

      if (unlinkedPayments.length > 0) {
        const paySnaps = await Promise.all(
          unlinkedPayments.map((p) => txn.get(doc(db, "payments", p.id))),
        );
        unlinkedPayments.forEach((p, idx) => {
          const paySnap = paySnaps[idx];
          if (paySnap?.exists?.()) {
            const payData = paySnap.data() as any;
            if (payData?.invoiceId && payData.invoiceId !== invoiceId) {
              return;
            }
            if (payData?.status && payData.status !== "verified") {
              return;
            }
            attributedPayments.push(p);
            if (!payData?.invoiceId) {
              paymentRefsToStamp.push(doc(db, "payments", p.id));
            }
          } else {
            attributedPayments.push(p);
          }
        });
      }

      const txnPaymentsTotal =
        attributedPayments.length === verifiedUsagePayments.length
          ? paymentsTotal
          : fromPaise(
              attributedPayments.reduce((sum, p) => sum + toPaise(p.amount), 0),
            );

      // Read separate add-on invoices inside the transaction so concurrent status changes trigger retries
      const separateInvoiceValidMap = new Map<string, boolean>();
      if (separateAddonInvoiceIds.length > 0) {
        const sepSnaps = await Promise.all(
          separateAddonInvoiceIds.map((sepInvId) =>
            txn.get(doc(db, "invoices", sepInvId)),
          ),
        );
        separateAddonInvoiceIds.forEach((sepInvId, idx) => {
          const sepSnap = sepSnaps[idx];
          if (sepSnap?.exists?.()) {
            const sepData = sepSnap.data() as Partial<Invoice>;
            const sepStatus = sepData?.status as string | undefined;
            const isValid =
              sepStatus !== "void" && sepStatus !== "cancelled";
            separateInvoiceValidMap.set(sepInvId, isValid);
          } else {
            separateInvoiceValidMap.set(sepInvId, false);
          }
        });
      }

      let standardTotalPaise = 0;
      let addonTotalPaise = 0;
      const allAddonOrders: typeof billableOrders = [];

      for (const [date, dailyOrders] of Array.from(ordersByDate.entries())) {
        const standardOrders = dailyOrders.filter((o) => !o.isAddon);
        const addonOrders = dailyOrders.filter((o) => o.isAddon);

        // De-duplicate add-on orders by order.id and exclude add-ons already billed on a non-voided separate invoice
        const seenAddonOrderIds = new Set<string>();
        addonOrders.forEach((ao) => {
          if (ao.id && seenAddonOrderIds.has(ao.id)) return;
          if (ao.id) seenAddonOrderIds.add(ao.id);
          if (
            ao.invoiceId &&
            ao.invoiceId !== invoiceId &&
            separateInvoiceValidMap.get(ao.invoiceId)
          ) {
            return;
          }
          addonTotalPaise += toPaise(ao.price || 0);
          allAddonOrders.push(ao);
        });

        // Ensure unique meal types per date to prevent duplicate billing if delivery confirmation was retried
        const seenMealsForDay = new Set<string>();
        const uniqueStandardOrders = standardOrders.filter((o) => {
          if (seenMealsForDay.has(o.mealType)) return false;
          seenMealsForDay.add(o.mealType);
          return true;
        });

        const meals = uniqueStandardOrders.map((o) => o.mealType);
        let key = "";
        if (
          meals.includes("breakfast") &&
          meals.includes("lunch") &&
          meals.includes("dinner")
        ) {
          key = "breakfast_lunch_dinner";
        } else if (meals.includes("breakfast") && meals.includes("lunch")) {
          key = "breakfast_lunch";
        } else if (meals.includes("lunch") && meals.includes("dinner")) {
          key = "lunch_dinner";
        } else if (meals.includes("breakfast") && meals.includes("dinner")) {
          key = "breakfast_dinner";
        } else if (meals.includes("breakfast")) {
          key = "breakfast";
        } else if (meals.includes("lunch")) {
          key = "lunch";
        } else if (meals.includes("dinner")) {
          key = "dinner";
        }

        if (key) {
          const remainingQtyByMeal: Record<
            "breakfast" | "lunch" | "dinner",
            number
          > = {
            breakfast: 0,
            lunch: 0,
            dinner: 0,
          };
          for (const o of uniqueStandardOrders) {
            const mt = o.mealType as "breakfast" | "lunch" | "dinner";
            if (mt === "breakfast" || mt === "lunch" || mt === "dinner") {
              remainingQtyByMeal[mt] =
                typeof o.mealQuantity === "number" && o.mealQuantity > 0
                  ? o.mealQuantity
                  : (subscription.quantity ?? 1);
            }
          }
          const canonicalMeals: Array<"breakfast" | "lunch" | "dinner"> = [
            "breakfast",
            "lunch",
            "dinner",
          ];
          while (true) {
            const activeMeals = canonicalMeals.filter(
              (m) => remainingQtyByMeal[m] > 0,
            );
            if (activeMeals.length === 0) break;
            const layerQty = Math.min(
              ...activeMeals.map((m) => remainingQtyByMeal[m]),
            );
            const layerKey = activeMeals.join("_");
            standardTotalPaise += toPaise(
              pricingService.calculateAggregatedAmount(
                liveSub,
                layerKey,
                layerQty,
                date,
              ),
            );
            for (const m of activeMeals) {
              remainingQtyByMeal[m] -= layerQty;
            }
          }
        }
      }

      const standardTotal = fromPaise(standardTotalPaise);
      const grossCycleChargePaise = standardTotalPaise + addonTotalPaise;
      const invoiceTotalAmount = fromPaise(grossCycleChargePaise);
      const invoiceCollectedAmount = txnPaymentsTotal; // verified payments for this cycle
      const invoiceCollectedPaise = toPaise(invoiceCollectedAmount);
      const invoicePaidAmount = fromPaise(
        Math.min(grossCycleChargePaise, invoiceCollectedPaise),
      );
      const remainingDuePaise = Math.max(
        0,
        grossCycleChargePaise - toPaise(invoicePaidAmount),
      );
      const remainingToRefund = fromPaise(
        Math.max(0, invoiceCollectedPaise - grossCycleChargePaise),
      );
      const isSettled = remainingDuePaise <= 0;

      const invoiceLineItems: InvoiceLineItem[] = [
        {
          description: `${(liveSub.planTier || "regular").toUpperCase()} Plan (${liveSub.billingCycle})`,
          quantity: 1,
          unitPrice: standardTotal,
          amount: standardTotal,
        },
        ...allAddonOrders.map((ao) => ({
          description: `Add-on: ${ao.mealName || ao.itemsLabel} (${ao.date})`,
          quantity: ao.addonQuantity || 1,
          unitPrice: ao.addonUnitPrice || ao.price,
          amount: ao.price,
          addonId: ao.addonId,
          mealType: ao.mealType,
          orderId: ao.id,
        })),
      ];

      txn.set(invoiceRef, {
        id: invoiceId,
        invoiceNumber,
        customerId: subscription.customerId,
        subscriptionId: subscription.id,
        lineItems: invoiceLineItems,
        subtotal: invoiceTotalAmount,
        taxRate: 0,
        taxAmount: 0,
        totalAmount: invoiceTotalAmount,
        paidAmount: invoicePaidAmount,
        collectedAmount: invoiceCollectedAmount,
        creditApplied: 0,
        depositHeld,
        remainingToRefund,
        ...(preExcludedOrderIds.length > 0
          ? { deductedOrderIds: preExcludedOrderIds }
          : {}),
        currency: "INR",
        status: isSettled ? "paid" : "issued",
        billingPeriodStart: cycleStartDate,
        billingPeriodEnd: effectiveEndDate,
        dueDate: today, // due immediately on generation
        paidAt: isSettled ? (serverTimestamp() as unknown as Timestamp) : null,
        paymentId: isSettled && attributedPayments.length > 0 ? attributedPayments[0].id : null,
        createdAt: serverTimestamp() as unknown as Timestamp,
        updatedAt: serverTimestamp() as unknown as Timestamp,
      });

      if (hasCounterDoc) {
        txn.set(counterRef, { [year]: nextCounterVal }, { merge: true });
      }

      for (const pRef of paymentRefsToStamp) {
        txn.update(pRef, {
          invoiceId,
          updatedAt: serverTimestamp() as unknown as Timestamp,
        });
      }

      // Under Phase 6B, wallet credit is eliminated for meal billing:
      // No creditApplied or cycle_credit ledger entries are generated, and user creditBalance is untouched.

      // 2. Auto-renew or Expire (record billing metadata if cancelled)
      if (reason === "cancelled" || liveSub.status === "cancelled") {
        txn.update(subRef, {
          lastBilledDate: effectiveEndDate,
          lastInvoiceId: invoiceId,
          updatedAt: serverTimestamp() as unknown as Timestamp,
        });
        console.log(
          `[BillingService] Settled cancelled subscription ${subscription.id} with invoice ${invoiceId}`,
        );
      } else if (liveSub.autoRenew !== false) {
        const currentEnd = liveSub.endDate || effectiveEndDate || today;
        const { nextStart, nextEnd } = computeNextPeriod(
          currentEnd,
          liveSub.billingCycle,
          holidayDates,
        );

        txn.update(subRef, {
          startDate: nextStart,
          endDate: nextEnd,
          status: "active",
          lastBilledDate: effectiveEndDate,
          lastInvoiceId: invoiceId,
          updatedAt: serverTimestamp() as unknown as Timestamp,
        });

        console.log(
          `[BillingService] Auto-renewed subscription ${subscription.id}: ${nextStart} to ${nextEnd}`,
        );
      } else {
          txn.update(subRef, {
            status: "expired",
            lastBilledDate: effectiveEndDate,
            lastInvoiceId: invoiceId,
            updatedAt: serverTimestamp() as unknown as Timestamp,
          });
          console.log(
            `[BillingService] Expired subscription ${subscription.id}`,
          );
        }
    });

    return true;
  }

  /**
   * Adjusts any existing issued or open invoice when one or more meal orders are cancelled.
   *
   * Business rules:
   * 1. Consumption-based billing: Cancelled meals directly reduce the invoice subtotal/total.
   * 2. No wallet credits: Do NOT add funds to customer creditBalance or create cycle_credit entries.
   * 3. Idempotency: Retrying cancellation cannot deduct the same meal twice.
   * 4. Unpaid / partially-paid invoices: Recalculate totalAmount and reconcile remainingDue while
   *    preserving payment history.
   * 5. Fully paid invoices: Do NOT silently fabricate refunds or credit. Flag for explicit authorized decision.
   * 6. Security deposits: Unaffected.
   */
  async reconcileCancelledOrdersForIssuedInvoices(options?: {
    customerId?: string;
    subscriptionId?: string;
    invoiceId?: string;
    actorUid?: string;
  }): Promise<{
    invoicesChecked: number;
    invoicesAdjusted: number;
    totalDeducted: number;
  }> {
    const actorUid = options?.actorUid || "system";
    const { accountsRepository } = await import("../firestore/accountsRepository");

    let candidateInvoices: Invoice[] = [];
    if (
      options?.invoiceId &&
      typeof accountsRepository.getInvoiceById === "function"
    ) {
      const inv = await accountsRepository.getInvoiceById(options.invoiceId);
      if (inv) candidateInvoices = [inv];
    } else if (
      options?.customerId &&
      typeof accountsRepository.getInvoicesByCustomerId === "function"
    ) {
      candidateInvoices = await accountsRepository.getInvoicesByCustomerId(
        options.customerId,
      );
    } else if (typeof accountsRepository.getAllInvoices === "function") {
      candidateInvoices = await accountsRepository.getAllInvoices();
    }

    if (!Array.isArray(candidateInvoices)) {
      candidateInvoices = [];
    }

    const eligibleInvoices = candidateInvoices.filter((inv) => {
      if (!inv || !inv.id) return false;
      if (inv.id.startsWith("inv_addon_")) return false;
      // Scope full-collection reconciliation to open invoices unless a specific invoiceId/customerId was requested (SYS-05)
      const includePaid = Boolean(options?.invoiceId || options?.customerId || options?.subscriptionId);
      if (
        inv.status !== "issued" &&
        inv.status !== "overdue" &&
        !(includePaid && inv.status === "paid")
      ) {
        return false;
      }
      if (options?.customerId && inv.customerId !== options.customerId) {
        return false;
      }
      if (
        options?.subscriptionId &&
        inv.subscriptionId !== options.subscriptionId
      ) {
        return false;
      }
      return true;
    });

    let invoicesChecked = 0;
    let invoicesAdjusted = 0;
    let totalDeducted = 0;

    const subCache = new Map<string, Subscription | null>();
    const subOrdersCache = new Map<string, Order[]>();

    for (const inv of eligibleInvoices) {
      invoicesChecked++;

      let sub: Subscription | null = null;
      if (inv.subscriptionId) {
        if (subCache.has(inv.subscriptionId)) {
          sub = subCache.get(inv.subscriptionId) ?? null;
        } else {
          try {
            sub =
              typeof subscriptionRepository.getById === "function"
                ? await subscriptionRepository.getById(inv.subscriptionId)
                : null;
          } catch (subErr) {
            console.warn(
              `[BillingService] Failed to load subscription ${inv.subscriptionId} for invoice ${inv.id}:`,
              subErr,
            );
            sub = null;
          }
          subCache.set(inv.subscriptionId, sub);
        }
      }

      if (inv.subscriptionId && !sub) {
        console.warn(
          `[BillingService] Skipping reconciliation for invoice ${inv.id}: subscription ${inv.subscriptionId} could not be resolved.`,
        );
        continue;
      }

      const effectiveSub: Subscription =
        sub ||
        ({
          id: "",
          customerId: inv.customerId,
          planTier: "regular",
          quantity: 1,
        } as Subscription);

      let orders: Order[] = [];
      if (inv.subscriptionId) {
        if (subOrdersCache.has(inv.subscriptionId)) {
          orders = subOrdersCache.get(inv.subscriptionId)!;
        } else {
          if (typeof orderRepository.getBySubscriptionId === "function") {
            try {
              const subOrders = await orderRepository.getBySubscriptionId(
                inv.subscriptionId,
              );
              if (Array.isArray(subOrders) && subOrders.length > 0) {
                orders = subOrders;
                subOrdersCache.set(inv.subscriptionId, orders);
              }
            } catch {
              // Fall back to date-range query below
            }
          }
        }
      }

      if (
        orders.length === 0 &&
        inv.customerId &&
        inv.billingPeriodStart &&
        inv.billingPeriodEnd &&
        typeof orderRepository.getCustomerOrdersInRange === "function"
      ) {
        const rangeOrders = await orderRepository.getCustomerOrdersInRange(
          inv.customerId,
          inv.billingPeriodStart,
          inv.billingPeriodEnd,
        );
        if (Array.isArray(rangeOrders)) {
          orders = rangeOrders;
        }
      }

      const deductedSet = new Set<string>(inv.deductedOrderIds || []);
      const alreadyNegatedIds = new Set<string>(
        (inv.lineItems || [])
          .filter((li) => li.orderId && li.amount < 0)
          .map((li) => li.orderId as string),
      );

      const cancelledOrdersForInvoice = (orders || []).filter((o) => {
        if (!o || !o.id) return false;
        if (o.isAddon) return false;
        if (o.status !== "cancelled") return false;
        if (
          inv.subscriptionId &&
          o.subscriptionId &&
          o.subscriptionId !== inv.subscriptionId
        ) {
          return false;
        }
        if (o.customerId && o.customerId !== inv.customerId) return false;
        if (deductedSet.has(o.id) || alreadyNegatedIds.has(o.id)) {
          return false;
        }
        if (o.invoiceId) {
          return o.invoiceId === inv.id;
        }
        return Boolean(
          inv.billingPeriodStart &&
            inv.billingPeriodEnd &&
            o.date &&
            o.date >= inv.billingPeriodStart &&
            o.date <= inv.billingPeriodEnd,
        );
      });

      if (cancelledOrdersForInvoice.length === 0) {
        continue;
      }

      const adjRes = await this.adjustInvoiceForCancelledOrders(
        cancelledOrdersForInvoice,
        effectiveSub,
        actorUid,
        inv.id,
      );
      if (adjRes.adjusted) {
        invoicesAdjusted++;
        totalDeducted = fromPaise(toPaise(totalDeducted) + toPaise(adjRes.deductedAmount));
      }
    }

    return { invoicesChecked, invoicesAdjusted, totalDeducted };
  }

  async adjustInvoiceForCancelledOrders(
    orders: Order[],
    subscription: Subscription,
    actorUid: string = "system",
    targetInvoiceIdOverride?: string,
  ): Promise<{ adjusted: boolean; invoiceId?: string; deductedAmount: number; remainingToRefund?: number }> {
    if (!orders || orders.length === 0) {
      return { adjusted: false, deductedAmount: 0 };
    }

    // 1. Locate relevant invoice: check explicit override, order.invoiceId, or open invoice for subscription
    const invoiceIdFromOrders =
      targetInvoiceIdOverride || orders.find((o) => o.invoiceId)?.invoiceId;
    let targetInvoice: Invoice | null = null;

    if (invoiceIdFromOrders) {
      const invSnap = await getDoc(doc(db, "invoices", invoiceIdFromOrders));
      if (invSnap.exists()) {
        targetInvoice = invSnap.data() as Invoice;
      }
    }

    if (!targetInvoice && !targetInvoiceIdOverride) {
      // Look for open / issued invoice for this subscription
      try {
        const { accountsRepository } = await import("../firestore/accountsRepository");
        const customerInvoices = await accountsRepository.getInvoicesByCustomerId(subscription.customerId);
        const openInv = customerInvoices.find(
          (inv) =>
            !inv.id?.startsWith("inv_addon_") &&
            (inv.subscriptionId === subscription.id || !inv.subscriptionId) &&
            (inv.status === "issued" || inv.status === "draft" || inv.status === "overdue" || inv.status === "paid") &&
            (!inv.billingPeriodStart ||
              !inv.billingPeriodEnd ||
              orders.some(
                (o) =>
                  o.date >= inv.billingPeriodStart! &&
                  o.date <= inv.billingPeriodEnd!,
              )),
        );
        if (openInv) {
          targetInvoice = openInv;
        }
      } catch (lookupErr) {
        console.warn(
          `[BillingService] Failed to query open invoices for customer ${subscription.customerId}:`,
          lookupErr,
        );
      }
    }

    // If no existing invoice has been issued yet, cancellation is naturally handled
    // at cycle-end by processSubscriptionEnd which excludes cancelled orders from billable consumption.
    if (!targetInvoice) {
      return { adjusted: false, deductedAmount: 0 };
    }

    // Do not modify void or separate add-on invoices
    if (
      targetInvoice.status === "void" ||
      targetInvoice.id?.startsWith("inv_addon_")
    ) {
      return { adjusted: false, invoiceId: targetInvoice.id, deductedAmount: 0 };
    }

    // Start transaction for atomic adjustment & idempotency
    const invoiceRef = doc(db, "invoices", targetInvoice.id);
    let finalDeducted = 0;
    let finalRemainingToRefund = 0;

    await runTransaction(db, async (txn) => {
      const invSnap = await txn.get(invoiceRef);
      if (!invSnap.exists()) return;
      const currentInv = invSnap.data() as Invoice;

      if (currentInv.status === "void") return;

      const existingLineItems = [...(currentInv.lineItems || [])];
      const deductedOrderIds = new Set<string>(currentInv.deductedOrderIds || []);

      let totalDeductionPaise = 0;
      const newLineItems = [...existingLineItems];

      for (const order of orders) {
        // Idempotency: skip if this order was already deducted
        if (deductedOrderIds.has(order.id!)) {
          continue;
        }

        // Also check if line items already contain this order's cancellation
        const alreadyInLineItems = existingLineItems.some(
          (li) => li.orderId === order.id && li.amount < 0,
        );
        if (alreadyInLineItems) {
          deductedOrderIds.add(order.id!);
          continue;
        }

        // Calculate authoritative price for this cancelled meal (unit price * quantity for non-addon orders)
        let mealPrice = 0;
        if (order.isAddon) {
          mealPrice =
            order.price && order.price > 0
              ? order.price
              : (order.addonUnitPrice || 0) * (order.addonQuantity || 1);
        } else {
          const qty = Math.max(1, order.mealQuantity || subscription.quantity || 1);
          const unitPrice =
            order.price && order.price > 0
              ? order.price
              : pricingService.calculateCancellationAmount(subscription, [order.mealType]);
          mealPrice = fromPaise(toPaise(unitPrice) * qty);
        }

        const mealPricePaise = toPaise(mealPrice);
        if (mealPricePaise > 0) {
          totalDeductionPaise += mealPricePaise;
          deductedOrderIds.add(order.id!);
          const normalizedPrice = fromPaise(mealPricePaise);
          newLineItems.push({
            description: `Cancelled meal: ${(order.mealType || "meal").toUpperCase()} (${order.date})`,
            quantity: 1,
            unitPrice: -normalizedPrice,
            amount: -normalizedPrice,
            mealType: order.mealType,
            orderId: order.id,
          });
        }
      }

      if (totalDeductionPaise <= 0) {
        return; // Nothing new to deduct
      }

      finalDeducted = fromPaise(totalDeductionPaise);
      const newSubtotalPaise = Math.max(0, toPaise(currentInv.subtotal || 0) - totalDeductionPaise);
      const newTotalAmountPaise = Math.max(0, toPaise(currentInv.totalAmount || 0) - totalDeductionPaise);
      const newSubtotal = fromPaise(newSubtotalPaise);
      const newTotalAmount = fromPaise(newTotalAmountPaise);

      // Reconcile paidAmount and remainingDue while strictly preserving payment history (Phase 6E Option A)
      const collected = getInvoiceCollectedAmount(currentInv);
      const collectedPaise = toPaise(collected);
      const newPaidAmount = fromPaise(Math.min(newTotalAmountPaise, collectedPaise));
      const confirmedRefundsPaise = Math.max(0, toPaise(currentInv.confirmedRefunds || 0));

      let newStatus: InvoiceStatus = currentInv.status;
      let remainingToRefund = 0;

      if (collectedPaise >= newTotalAmountPaise) {
        newStatus = "paid";
        // Excess paid amount calculated as max(0, collectedAmount - revisedTotalAmount - confirmedRefunds)
        remainingToRefund = fromPaise(
          Math.max(0, collectedPaise - newTotalAmountPaise - confirmedRefundsPaise),
        );
        finalRemainingToRefund = remainingToRefund;
      } else {
        newStatus = currentInv.status === "paid" ? "issued" : currentInv.status;
        remainingToRefund = 0;
        finalRemainingToRefund = 0;
      }

      txn.update(invoiceRef, {
        lineItems: newLineItems,
        subtotal: newSubtotal,
        totalAmount: newTotalAmount,
        paidAmount: newPaidAmount, // Strictly capped at newTotalAmount under Option A contract
        collectedAmount: collected, // Explicitly preserve verified payment collections
        status: newStatus,
        remainingToRefund,
        paidAt: newStatus === "paid" && !currentInv.paidAt ? serverTimestamp() : currentInv.paidAt || null,
        deductedOrderIds: Array.from(deductedOrderIds),
        updatedAt: serverTimestamp(),
      });
    });

    if (finalDeducted > 0) {
      try {
        const { auth } = await import("@/shared/lib/firebase");
        const { auditRepository } = await import("../firestore/auditRepository");
        const callerUid = auth?.currentUser?.uid;
        const effectiveActorUid =
          callerUid && callerUid !== "system" ? callerUid : actorUid;
        const effectiveActorRole =
          callerUid && callerUid !== "system"
            ? callerUid === subscription.customerId
              ? "customer"
              : "system"
            : "system";
        await auditRepository.logAction(
          "invoice_adjusted_for_cancellation",
          effectiveActorUid,
          effectiveActorRole,
          effectiveActorRole === "customer" ? "Customer" : "BillingService",
          targetInvoice.id,
          "invoice",
          {
            invoiceId: targetInvoice.id,
            deductedAmount: finalDeducted,
            remainingToRefund: finalRemainingToRefund,
            requiresManualRefundAction: finalRemainingToRefund > 0,
            orderIds: orders.map((o) => o.id),
            customerId: subscription.customerId,
            subscriptionId: subscription.id,
          },
        );
      } catch (auditErr) {
        console.warn(
          `[BillingService] Failed to write audit log for invoice ${targetInvoice.id} cancellation adjustment:`,
          auditErr,
        );
      }
    }

    return {
      adjusted: finalDeducted > 0,
      invoiceId: targetInvoice.id,
      deductedAmount: finalDeducted,
      remainingToRefund: finalRemainingToRefund,
    };
  }
}

export const billingService = new BillingService();
