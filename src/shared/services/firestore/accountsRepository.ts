import { db } from "@/shared/lib/firebase";
import { sanitizeSpreadsheetValue } from "@/shared/utils/spreadsheet";
import { getTodayInTimezone } from "@/shared/lib/date";
import { toPaise, fromPaise } from "@/shared/utils/currency";
import type { Invoice, ManualPayment, Order } from "@/shared/types";
import {
  getInvoicePaidAmount,
  isInvoiceCollectedAmountKnown,
  getInvoiceRemainingDue,
  getInvoiceRemainingToRefund,
} from "@/shared/types";
import {
  collection,
  query,
  where,
  getDocs,
  orderBy,
  Timestamp,
  doc,
  serverTimestamp,
  runTransaction,
} from "firebase/firestore";

export class AccountsRepository {
  /**
   * Get all captured payments within a date range.
   */
  async getPaymentsInRange(
    startDate: Date,
    endDate: Date,
  ): Promise<ManualPayment[]> {
    const q = query(
      collection(db, "payments"),
      where("status", "==", "verified"),
      where("createdAt", ">=", Timestamp.fromDate(startDate)),
      where("createdAt", "<=", Timestamp.fromDate(endDate)),
      orderBy("createdAt", "desc"),
    );
    const snap = await getDocs(q);
    return snap.docs.map((doc) => doc.data() as ManualPayment);
  }

  /**
   * Get all invoices within a date range.
   */
  async getInvoicesInRange(startDate: Date, endDate: Date): Promise<Invoice[]> {
    const q = query(
      collection(db, "invoices"),
      where("createdAt", ">=", Timestamp.fromDate(startDate)),
      where("createdAt", "<=", Timestamp.fromDate(endDate)),
      orderBy("createdAt", "desc"),
    );
    const snap = await getDocs(q);
    return snap.docs.map((doc) => doc.data() as Invoice);
  }

  /**
   * Get all orders within a specific business date range (by date string).
   */
  async getOrdersInDateRange(
    startDateStr: string,
    endDateStr: string,
  ): Promise<Order[]> {
    const q = query(
      collection(db, "orders"),
      where("date", ">=", startDateStr),
      where("date", "<=", endDateStr),
      orderBy("date", "desc"),
    );
    const snap = await getDocs(q);
    return snap.docs.map((doc) => doc.data() as Order);
  }

  /**
   * Request a backend-generated daily report.
   * Returns raw CSV string instead of a data URI to handle large reports.
   */
  async generateDailyReport(date: string): Promise<string> {
    const orders = await this.getOrdersInDateRange(date, date);
    let csvContent = "ID,Customer ID,Date,Tier,Meal Type,Status\n";
    orders.forEach((order) => {
      // Sanitize formula prefixes and escape values properly for CSV
      const escapeCsv = (val: any) => {
        if (val == null) return "";
        const sanitized =
          typeof val === "string" ? sanitizeSpreadsheetValue(val) : val;
        const str = String(sanitized);
        if (
          str.includes(",") ||
          str.includes('"') ||
          str.includes("\n") ||
          str.includes("\r")
        ) {
          return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
      };

      const row = [
        escapeCsv(order.id),
        escapeCsv(order.customerId),
        escapeCsv(order.date),
        escapeCsv(order.planTier),
        escapeCsv(order.mealType),
        escapeCsv(order.status),
      ].join(",");
      csvContent += row + "\n";
    });
    return csvContent;
  }

  /**
   * Get all invoices for a specific month (e.g. "2026-07").
   * Captures both invoices whose billing cycle ended in that month (including month-end bills
   * generated on the 1st of the following month) and any ad-hoc invoices created in that month.
   */
  async getInvoicesForMonth(monthStr: string): Promise<Invoice[]> {
    const year = parseInt(monthStr.split("-")[0]);
    const month = parseInt(monthStr.split("-")[1]);
    const paddedMonth = month.toString().padStart(2, "0");
    const lastDay = new Date(year, month, 0).getDate();
    const paddedLastDay = lastDay.toString().padStart(2, "0");

    const startDateStr = `${year}-${paddedMonth}-01`;
    const endDateStr = `${year}-${paddedMonth}-${paddedLastDay}`;

    const invoicesMap = new Map<string, Invoice>();

    try {
      // 1. Query by billingPeriodEnd (all subscription cycle bills ending in this month)
      const qBilling = query(
        collection(db, "invoices"),
        where("billingPeriodEnd", ">=", startDateStr),
        where("billingPeriodEnd", "<=", endDateStr),
      );
      const snapBilling = await getDocs(qBilling);
      snapBilling.docs.forEach((d) => {
        invoicesMap.set(d.id, d.data() as Invoice);
      });
    } catch (err) {
      console.warn("[accountsRepository] getInvoicesForMonth billing query error:", err);
    }

    try {
      // 2. Query by createdAt (covers ad-hoc manual invoices created in this month)
      const startDate = new Date(`${startDateStr}T00:00:00+05:30`);
      const endDate = new Date(`${endDateStr}T23:59:59.999+05:30`);
      const qCreated = query(
        collection(db, "invoices"),
        where("createdAt", ">=", Timestamp.fromDate(startDate)),
        where("createdAt", "<=", Timestamp.fromDate(endDate)),
      );
      const snapCreated = await getDocs(qCreated);
      snapCreated.docs.forEach((d) => {
        const inv = d.data() as Invoice;
        // Include if no billingPeriodEnd or if it also belongs to this month
        if (!inv.billingPeriodEnd || inv.billingPeriodEnd.startsWith(monthStr)) {
          invoicesMap.set(d.id, inv);
        }
      });
    } catch (err) {
      console.warn("[accountsRepository] getInvoicesForMonth created query error:", err);
    }

    return Array.from(invoicesMap.values()).sort((a, b) => {
      const timeA = (a.createdAt as any)?.seconds ?? 0;
      const timeB = (b.createdAt as any)?.seconds ?? 0;
      return timeB - timeA;
    });
  }

  /**
   * Get all invoices for a specific customer, newest first.
   */
  async getInvoicesByCustomerId(customerId: string): Promise<Invoice[]> {
    const q = query(
      collection(db, "invoices"),
      where("customerId", "==", customerId),
    );
    const snap = await getDocs(q);
    const invoices = snap.docs.map((doc) => doc.data() as Invoice);
    return invoices.sort((a, b) => {
      const timeA = (a.createdAt as any)?.seconds ?? 0;
      const timeB = (b.createdAt as any)?.seconds ?? 0;
      return timeB - timeA;
    });
  }

  /**
   * Request a backend-generated monthly report.
   * Returns raw CSV string instead of a data URI.
   * Ensures timezone boundaries strictly follow IST (Asia/Kolkata).
   */
  async generateMonthlyReport(monthStr: string): Promise<string> {
    const year = parseInt(monthStr.split("-")[0]);
    const month = parseInt(monthStr.split("-")[1]);
    const paddedMonth = month.toString().padStart(2, "0");
    const lastDay = new Date(year, month, 0).getDate();
    const paddedLastDay = lastDay.toString().padStart(2, "0");

    const startDate = new Date(`${year}-${paddedMonth}-01T00:00:00+05:30`);
    const endDate = new Date(
      `${year}-${paddedMonth}-${paddedLastDay}T23:59:59.999+05:30`,
    );

    const invoices = await this.getInvoicesInRange(startDate, endDate);
    let csvContent =
      "Invoice Number,Customer ID,Billing Period Start,Billing Period End,Subtotal,Deposit Held,Total Due,Paid Amount,Collected Amount,Remaining Due,Remaining to Refund,Status,Date\n";
    invoices.forEach((inv) => {
      const dateStr =
        inv.createdAt && (inv.createdAt as any).seconds
          ? getTodayInTimezone("Asia/Kolkata", new Date((inv.createdAt as any).seconds * 1000))
          : "";

      const escapeCsv = (val: any) => {
        if (val == null) return "";
        const sanitized =
          typeof val === "string" ? sanitizeSpreadsheetValue(val) : val;
        const str = String(sanitized);
        if (
          str.includes(",") ||
          str.includes('"') ||
          str.includes("\n") ||
          str.includes("\r")
        ) {
          return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
      };

      const collectedStr = isInvoiceCollectedAmountKnown(inv)
        ? inv.collectedAmount
        : "Unknown (Legacy)";

      const row = [
        escapeCsv(inv.invoiceNumber || inv.id),
        escapeCsv(inv.customerId),
        escapeCsv(inv.billingPeriodStart || ""),
        escapeCsv(inv.billingPeriodEnd || ""),
        escapeCsv(inv.subtotal ?? inv.totalAmount),
        escapeCsv(inv.depositHeld ?? 0),
        escapeCsv(inv.totalAmount),
        escapeCsv(getInvoicePaidAmount(inv)),
        escapeCsv(collectedStr),
        escapeCsv(getInvoiceRemainingDue(inv)),
        escapeCsv(getInvoiceRemainingToRefund(inv)),
        escapeCsv(inv.status),
        escapeCsv(dateStr),
      ].join(",");
      csvContent += row + "\n";
    });
    return csvContent;
  }

  /**
   * Get all invoices, optionally filtered by status or customerId, ordered newest first.
   */
  async getAllInvoices(filter?: {
    status?: string;
    customerId?: string;
  }): Promise<Invoice[]> {
    let invoices: Invoice[] = [];

    if (filter?.customerId) {
      invoices = await this.getInvoicesByCustomerId(filter.customerId);
    } else {
      const q = query(collection(db, "invoices"), orderBy("createdAt", "desc"));
      const snap = await getDocs(q);
      invoices = snap.docs.map((doc) => doc.data() as Invoice);
    }

    if (filter?.status && filter.status !== "all") {
      invoices = invoices.filter((inv) => inv.status === filter.status);
    }

    return invoices;
  }

  /**
   * Get an invoice by its unique document ID.
   */
  async getInvoiceById(invoiceId: string): Promise<Invoice | null> {
    if (!invoiceId) return null;
    const { getDoc } = await import("firebase/firestore");
    const snap = await getDoc(doc(db, "invoices", invoiceId));
    if (!snap.exists()) return null;
    return snap.data() as Invoice;
  }

  /**
   * Void an invoice with mandatory audit reason. Does not delete historical document.
   */
  async voidInvoice(
    invoiceId: string,
    reason: string,
    adminUid: string,
    adminName = "Admin",
    actorRole: string = "admin",
  ): Promise<void> {
    if (!invoiceId) throw new Error("Invoice ID is required");
    if (!reason || !reason.trim()) throw new Error("Void reason is mandatory");

    const { runTransaction } = await import("firebase/firestore");
    const invoiceRef = doc(db, "invoices", invoiceId);

    await runTransaction(db, async (txn) => {
      const snap = await txn.get(invoiceRef);
      if (!snap.exists()) throw new Error("Invoice not found");
      const inv = snap.data() as Invoice;
      if (inv.status === "void") throw new Error("Invoice is already voided");
      if (inv.status === "paid") {
        throw new Error(
          "Paid invoices cannot be voided directly. Refund or adjust payments first.",
        );
      }

      txn.update(invoiceRef, {
        status: "void",
        voidedAt: serverTimestamp(),
        voidedBy: adminUid,
        voidReason: reason.trim(),
        updatedAt: serverTimestamp(),
      });
    });

    try {
      const { auditRepository } = await import("./auditRepository");
      await auditRepository.logAction(
        "invoice_voided",
        adminUid,
        actorRole,
        adminName,
        invoiceId,
        "invoice",
        { invoiceId, reason: reason.trim() },
      );
    } catch (err) {
      console.warn("[accountsRepository] audit log failed for voidInvoice:", err);
    }
  }

  /**
   * Record an offline payment (cash, UPI, bank transfer) directly against an issued invoice.
   */
  async recordOfflinePayment(params: {
    invoiceId: string;
    amount: number;
    paymentMethod: import("@/shared/types").PaymentMethod;
    referenceNumber?: string;
    paymentDate?: string;
    notes?: string;
    adminUid: string;
    adminName?: string;
    actorRole?: string;
    idempotencyKey?: string;
  }): Promise<string> {
    const {
      invoiceId,
      amount,
      paymentMethod,
      referenceNumber = null,
      paymentDate = getTodayInTimezone("Asia/Kolkata"),
      notes = null,
      adminUid,
      adminName = "Admin",
      actorRole = "admin",
      idempotencyKey,
    } = params;

    if (!invoiceId) throw new Error("Invoice ID is required");
    if (typeof amount !== "number" || isNaN(amount) || amount <= 0) {
      throw new Error("Payment amount must be a positive number");
    }

    const { runTransaction } = await import("firebase/firestore");
    const invoiceRef = doc(db, "invoices", invoiceId);
    const paymentId = idempotencyKey?.trim()
      ? `off_${idempotencyKey.trim().replace(/[^a-zA-Z0-9_-]/g, "_")}`
      : crypto.randomUUID();
    const paymentRef = doc(db, "payments", paymentId);

    let customerId = "";
    let finalPaidAmount = 0;
    let finalCollectedAmount = 0;
    let finalRemainingToRefund = 0;
    let wasReplay = false;

    await runTransaction(db, async (txn) => {
      if (idempotencyKey?.trim()) {
        const existingPaySnap = await txn.get(paymentRef);
        if (existingPaySnap.exists()) {
          wasReplay = true;
          return; // Idempotent retry
        }
      }
      const invSnap = await txn.get(invoiceRef);
      if (!invSnap.exists()) throw new Error("Invoice not found");
      const invoice = invSnap.data() as Invoice;

      if (invoice.status === "paid") {
        throw new Error("Invoice is already fully paid");
      }
      if (invoice.status === "void") {
        throw new Error("Cannot record payment for a voided invoice");
      }

      customerId = invoice.customerId;
      const totalAmount = invoice.totalAmount;
      const currentCollected = typeof (invoice as any).collectedAmount === "number"
        ? (invoice as any).collectedAmount
        : (typeof invoice.paidAmount === "number" ? invoice.paidAmount : 0);
      const totalPaise = toPaise(totalAmount);
      const newCollectedPaise = toPaise(currentCollected) + toPaise(amount);
      const newCollectedAmount = fromPaise(newCollectedPaise);
      finalCollectedAmount = newCollectedAmount;

      const newPaidPaise = Math.min(totalPaise, newCollectedPaise);
      const newPaidAmount = fromPaise(newPaidPaise);
      finalPaidAmount = newPaidAmount;

      // 1. Fetch customer details for denormalized payment record
      const userRef = doc(db, "users", customerId);
      const userSnap = await txn.get(userRef);
      const userData = userSnap.exists() ? userSnap.data() : null;
      const customerName = userData?.fullName || "Customer";
      const customerDisplayId = userData?.displayId || null;

      // 2. Create verified payment record
      txn.set(paymentRef, {
        id: paymentId,
        subscriptionId: invoice.subscriptionId || "manual",
        invoiceId: invoice.id,
        customerId,
        customerName,
        customerDisplayId,
        amount,
        currency: "INR",
        purpose: "usage",
        paymentMethod,
        referenceNumber,
        paymentDate,
        status: "verified",
        verifiedBy: adminUid,
        verificationDate: serverTimestamp(),
        verificationNotes: notes || `Recorded offline via admin (${adminName})`,
        screenshotUrl: null,
        billingMonth: paymentDate.substring(0, 7),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 3. Handle payment calculation and reconciliation (Phase 6E - Option A)
      const isPaidInFull = newPaidPaise >= totalPaise;
      const confirmedRefundsPaise = Math.max(0, toPaise((invoice as any).confirmedRefunds || 0));
      const remainingToRefund = fromPaise(Math.max(0, newCollectedPaise - totalPaise - confirmedRefundsPaise));
      finalRemainingToRefund = remainingToRefund;

      txn.update(invoiceRef, {
        paidAmount: newPaidAmount, // Option A: strictly capped at totalAmount
        collectedAmount: newCollectedAmount, // Total cash received
        status: isPaidInFull ? "paid" : "issued",
        remainingToRefund,
        paidAt: isPaidInFull && !invoice.paidAt ? serverTimestamp() : invoice.paidAt || null,
        paymentId,
        updatedAt: serverTimestamp(),
      });
    });

    if (wasReplay) return paymentId;

    try {
      const { auditRepository } = await import("./auditRepository");
      await auditRepository.logAction(
        "offline_payment_recorded",
        adminUid,
        actorRole,
        adminName,
        paymentId,
        "payment",
        {
          paymentId,
          invoiceId,
          customerId,
          amount,
          paymentMethod,
          paidAmount: finalPaidAmount,
          collectedAmount: finalCollectedAmount,
          remainingToRefund: finalRemainingToRefund,
        },
      );
    } catch (auditErr) {
      console.warn("[accountsRepository] audit log failed for offline payment:", auditErr);
    }

    return paymentId;
  }

  /**
   * Generates the next sequential invoice number using an atomic transaction on settings/invoiceCounters.
   * Format: `${prefix}-${year}-${padZero(count, 5)}` (e.g. `INV-2026-00001`).
   */
  async generateNextInvoiceNumber(customPrefix = "INV"): Promise<string> {
    const year = getTodayInTimezone("Asia/Kolkata").slice(0, 4);
    const counterRef = doc(db, "settings", "invoiceCounters");
    const maxRetries = 5;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await runTransaction(db, async (transaction) => {
          const counterDoc = await transaction.get(counterRef);
          let count = 0;
          if (counterDoc.exists()) {
            const data = counterDoc.data();
            if (year in data && data[year] !== undefined) {
              if (
                typeof data[year] === "number" &&
                Number.isInteger(data[year]) &&
                data[year] >= 0
              ) {
                count = data[year];
              } else {
                throw new Error(
                  `[AccountsRepository] Invalid invoice counter value for year ${year}: ${String(data[year])}`,
                );
              }
            }
          }
          const newCount = count + 1;
          transaction.set(counterRef, { [year]: newCount }, { merge: true });
          const padded = String(newCount).padStart(5, "0");
          return `${customPrefix}-${year}-${padded}`;
        });
      } catch (err) {
        if (
          err instanceof Error &&
          err.message.includes("Invalid invoice counter value")
        ) {
          throw err;
        }
        if (attempt < maxRetries) {
          await new Promise((resolve) =>
            setTimeout(resolve, attempt * 60 + Math.random() * 40),
          );
          continue;
        }
        throw new Error(
          `[AccountsRepository] Failed to allocate sequential GST invoice number after ${maxRetries} attempts: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    throw new Error("[AccountsRepository] Failed to allocate sequential GST invoice number.");
  }

  /**
   * Generate a manual invoice (e.g. for one-time catering or adjustments) atomically with its sequential invoice number.
   */
  async generateInvoice(payload: {
    customerId: string;
    amount: number;
    description: string;
  }): Promise<void> {
    const invoiceId = crypto.randomUUID();
    const todayIst = getTodayInTimezone("Asia/Kolkata");
    const year = todayIst.slice(0, 4);
    const dueDateIst = getTodayInTimezone(
      "Asia/Kolkata",
      new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    );
    const cleanAmount = fromPaise(toPaise(payload.amount));
    const counterRef = doc(db, "settings", "invoiceCounters");
    const invoiceRef = doc(db, "invoices", invoiceId);

    await runTransaction(db, async (txn) => {
      const counterDoc = await txn.get(counterRef);
      let count = 0;
      if (counterDoc.exists()) {
        const data = counterDoc.data();
        if (year in data && data[year] !== undefined) {
          if (typeof data[year] === "number" && Number.isInteger(data[year]) && data[year] >= 0) {
            count = data[year];
          } else {
            throw new Error(
              `[AccountsRepository] Invalid invoice counter value for year ${year}: ${String(data[year])}`,
            );
          }
        }
      }
      const newCount = count + 1;
      const invoiceNumber = `INV-${year}-${String(newCount).padStart(5, "0")}`;
      txn.set(counterRef, { [year]: newCount }, { merge: true });
      txn.set(invoiceRef, {
        id: invoiceId,
        invoiceNumber,
        customerId: payload.customerId,
        subscriptionId: null,
        lineItems: [
          {
            description: payload.description,
            quantity: 1,
            unitPrice: cleanAmount,
            amount: cleanAmount,
          },
        ],
        subtotal: cleanAmount,
        taxRate: 0,
        taxAmount: 0,
        totalAmount: cleanAmount,
        paidAmount: 0,
        collectedAmount: 0,
        remainingToRefund: 0,
        creditApplied: 0,
        currency: "INR",
        status: "issued",
        billingPeriodStart: todayIst,
        billingPeriodEnd: todayIst,
        dueDate: dueDateIst,
        paidAt: null,
        paymentId: null,
        createdAt: serverTimestamp(),
      });
    });
  }
}

export const accountsRepository = new AccountsRepository();
