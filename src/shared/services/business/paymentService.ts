import { Timestamp } from "firebase/firestore";
import {
  runTransaction,
  doc,
  serverTimestamp,
  where,
} from "firebase/firestore";
import { db, auth } from "@/shared/lib/firebase";
import type { ManualPayment, SubmitPaymentInput } from "@/shared/types";
import { parseFirestoreDate } from "@/shared/utils/dateUtils";
import { paymentRepository } from "../firestore/paymentRepository";
import { getTodayInTimezone } from "@/shared/lib/date";
import { userRepository } from "../firestore/userRepository";
import {
  notifyPaymentSubmitted,
  notifyPaymentVerified,
  notifyPaymentReminder,
  notifyInvoiceGenerated,
} from "../firestore/notificationService";
import { auditRepository } from "../firestore/auditRepository";
import type { InvoiceData } from "@/shared/utils/generateInvoicePdf";
import { formatAllottedId } from "@/shared/utils/displayId";
import { sendInvoiceEmail } from "@/shared/services/email/sendInvoiceEmail";
import { toPaise, fromPaise } from "@/shared/utils/currency";

class PaymentService {
  private readonly inFlightInvoiceSubmissions = new Set<string>();

  /**
   * Submit a new payment for a subscription.
   * Stores screenshotUrl and billingMonth alongside the payment.
   */
  async submitPayment(
    input: SubmitPaymentInput,
    customerId: string,
    customerName: string,
  ): Promise<string> {
    const invoiceSubmissionKey = input.invoiceId
      ? `${customerId}:${input.invoiceId}`
      : null;
    if (invoiceSubmissionKey) {
      if (this.inFlightInvoiceSubmissions.has(invoiceSubmissionKey)) {
        throw new Error(
          "A payment submission for this invoice is already in progress.",
        );
      }
      this.inFlightInvoiceSubmissions.add(invoiceSubmissionKey);
    }

    try {
      const billingMonth = input.billingMonth ?? getTodayInTimezone().slice(0, 7); // fallback: "YYYY-MM"

      let customerDisplayId: string | undefined;
      let customerSnap: any = null;
      try {
        customerSnap = await userRepository.getById(customerId);
        if (customerSnap?.displayId) {
          customerDisplayId = customerSnap.displayId;
        }
      } catch {
        // Non-blocking lookup
      }

      if (input.invoiceId) {
        try {
          const { accountsRepository } = await import(
            "../firestore/accountsRepository"
          );
          const invoice = await accountsRepository.getInvoiceById(input.invoiceId);
          if (invoice) {
            if (invoice.customerId !== customerId) {
              throw new Error("Payment invoice does not belong to this customer.");
            }
            if (invoice.status === "void") {
              throw new Error("Cannot submit payment against a voided invoice.");
            }
          }
        } catch (err: any) {
          if (
            err?.message?.includes("voided") ||
            err?.message?.includes("does not belong")
          ) {
            throw err;
          }
        }

        if (typeof paymentRepository.getByCustomerId === "function") {
          try {
            const existingPayments =
              await paymentRepository.getByCustomerId(customerId);
            if (
              Array.isArray(existingPayments) &&
              existingPayments.some(
                (p) => p.invoiceId === input.invoiceId && p.status === "pending",
              )
            ) {
              throw new Error(
                "A pending payment for this invoice is already awaiting verification.",
              );
            }
          } catch (err: any) {
            if (err?.message?.includes("already awaiting verification")) {
              throw err;
            }
          }
        }
      }

      let paymentId: string;
      if (input.invoiceId) {
        const targetInvoiceId = input.invoiceId;
        paymentId = await runTransaction(db, async (txn) => {
          const candidatePaymentId = crypto.randomUUID();
          const lockRef = doc(db, "paymentLocks", targetInvoiceId);
          const invRef = doc(db, "invoices", targetInvoiceId);
          const paymentRef = doc(db, "payments", candidatePaymentId);

          const lockSnap = await txn.get(lockRef);
          if (lockSnap.exists()) {
            throw new Error(
              "A pending payment for this invoice is already awaiting verification.",
            );
          }

          const invSnap = await txn.get(invRef);
          if (invSnap.exists()) {
            const invData = invSnap.data() as any;
            if (invData.customerId && invData.customerId !== customerId) {
              throw new Error(
                "Payment invoice does not belong to this customer.",
              );
            }
            if (invData.status === "void") {
              throw new Error("Cannot submit payment against a voided invoice.");
            }
          }

          txn.set(lockRef, {
            customerId,
            invoiceId: targetInvoiceId,
            paymentId: candidatePaymentId,
            status: "pending",
            createdAt: serverTimestamp() as unknown as Timestamp,
            updatedAt: serverTimestamp() as unknown as Timestamp,
          });

          txn.set(paymentRef, {
            id: candidatePaymentId,
            subscriptionId: input.subscriptionId,
            invoiceId: targetInvoiceId,
            customerId,
            customerName,
            customerDisplayId: customerDisplayId ?? null,
            amount: input.amount,
            currency: "INR",
            purpose: input.purpose || "usage",
            paymentMethod: input.paymentMethod,
            referenceNumber: input.referenceNumber,
            paymentDate: input.paymentDate || getTodayInTimezone(),
            screenshotUrl: input.screenshotUrl ?? null,
            billingMonth,
            status: "pending",
            verificationDate: null,
            verifiedBy: null,
            verificationNotes: null,
            createdAt: serverTimestamp() as unknown as Timestamp,
            updatedAt: serverTimestamp() as unknown as Timestamp,
          });

          return candidatePaymentId;
        });
      } else {
        paymentId = await paymentRepository.create({
          subscriptionId: input.subscriptionId,
          invoiceId: null,
          customerId,
          customerName,
          customerDisplayId: customerDisplayId ?? null,
          amount: input.amount,
          currency: "INR",
          purpose: input.purpose || "usage",
          paymentMethod: input.paymentMethod,
          referenceNumber: input.referenceNumber,
          paymentDate: input.paymentDate || getTodayInTimezone(),
          screenshotUrl: input.screenshotUrl ?? null,
          billingMonth,
          status: "pending",
          verificationDate: null,
          verifiedBy: null,
          verificationNotes: null,
          createdAt:
            serverTimestamp() as unknown as Timestamp as unknown as Timestamp,
          updatedAt:
            serverTimestamp() as unknown as Timestamp as unknown as Timestamp,
        });
      }

    const displayName = customerDisplayId
      ? `${customerName} (${customerDisplayId})`
      : customerName;

    // Notify customer (always permitted by security rules)
    try {
      await notifyPaymentSubmitted(
        customerId,
        displayName,
        paymentId,
        input.amount,
        [],
      );
    } catch (err) {
      console.error("Failed to send customer payment submitted notification", err);
    }

    // Best-effort notify admins (only when caller is admin/accounts; customers cannot list /users)
    try {
      const callerUid = auth?.currentUser?.uid;
      const callerProfile =
        callerUid && callerUid === customerId
          ? customerSnap
          : callerUid
            ? await userRepository.getById(callerUid).catch(() => null)
            : null;
      if (callerProfile?.role === "admin" || callerProfile?.role === "accounts") {
        const admins = await userRepository.list(where("role", "==", "admin"));
        const adminIds = admins.map((a) => a.id);
        if (adminIds.length > 0) {
          await notifyPaymentSubmitted(
            customerId,
            displayName,
            paymentId,
            input.amount,
            adminIds,
          );
        }
      }
    } catch {
      // Non-blocking: customers cannot list other users under privacy security rules.
    }

      try {
        await auditRepository.logAction(
          "payment_submitted",
          customerId,
          "customer",
          customerName,
          paymentId,
          "payment",
          {
            amount: input.amount,
            paymentMethod: input.paymentMethod,
            referenceNumber: input.referenceNumber,
            purpose: input.purpose || "usage",
            subscriptionId: input.subscriptionId,
            customerId,
            billingMonth,
          },
        );
      } catch (err) {
        console.warn("[PaymentService] Failed to log audit for payment submission:", err);
      }

      return paymentId;
    } finally {
      if (invoiceSubmissionKey) {
        this.inFlightInvoiceSubmissions.delete(invoiceSubmissionKey);
      }
    }
  }

  /**
   * Approve a pending payment:
   *  1. Mark payment verified in a Firestore transaction
   *  2. Activate the subscription
   *  3. Create an invoice record
   *  4. Generate a PDF bill (browser-side, jsPDF)
   *  5. Email the invoice to the customer (EmailJS)
   */
  async approvePayment(
    paymentId: string,
    adminUid: string,
    notes?: string,
    /** Extra data needed for the PDF / email — pass from the admin UI */
    meta?:
      | {
          customerEmail: string;
          customerName: string;
          planName: string;
          planTier: string;
          deliveryAddress: string;
          pricePerDay: number;
          quantity?: number;
        }
      | string,
    adminName?: string,
  ): Promise<ManualPayment> {
    const resolvedAdminName =
      typeof meta === "string" ? meta : adminName || "Admin";
    const resolvedMeta =
      typeof meta === "object" && meta !== null ? meta : undefined;

    let capturedPayment!: ManualPayment;

    // 1. Fetch payment snapshot beforehand to inspect purpose and invoice reference
    const { getDoc } = await import("firebase/firestore");
    const prePaymentSnap = await getDoc(doc(db, "payments", paymentId));
    if (!prePaymentSnap.exists()) throw new Error("Payment not found");
    const prePayment = prePaymentSnap.data() as ManualPayment;
    if (prePayment.status !== "pending") {
      throw new Error(`Cannot approve payment with status ${prePayment.status}. Only pending payments can be approved.`);
    }

    let targetInvoiceId: string | null = null;
    if (prePayment.purpose !== "security_deposit") {
      const { accountsRepository } = await import(
        "../firestore/accountsRepository"
      );
      // Preference 1: Explicit invoice reference
      if (prePayment.invoiceId) {
        const explicitInv = await accountsRepository.getInvoiceById(
          prePayment.invoiceId,
        );
        if (explicitInv) {
          if (explicitInv.status === "void") {
            throw new Error(
              `Cannot approve payment linked to void invoice ${explicitInv.invoiceNumber || explicitInv.id}. The target invoice has been voided.`,
            );
          }
          if (explicitInv.customerId === prePayment.customerId) {
            targetInvoiceId = prePayment.invoiceId;
          }
        }

        if (targetInvoiceId) {
          try {
            const { billingService } = await import("./billingService");
            await billingService.reconcileCancelledOrdersForIssuedInvoices({
              customerId: prePayment.customerId,
              subscriptionId:
                prePayment.subscriptionId &&
                prePayment.subscriptionId !== "manual"
                  ? prePayment.subscriptionId
                  : undefined,
              invoiceId: targetInvoiceId,
              actorUid: adminUid,
            });
          } catch (reconcileErr) {
            console.warn(
              "[PaymentService] Pre-approval cancellation reconciliation skipped/failed:",
              reconcileErr,
            );
          }
        }
      } else {
        // Reconcile any customer-cancelled meals on issued invoices before picking open candidates
        if (prePayment.customerId) {
          try {
            const { billingService } = await import("./billingService");
            await billingService.reconcileCancelledOrdersForIssuedInvoices({
              customerId: prePayment.customerId,
              subscriptionId:
                prePayment.subscriptionId &&
                prePayment.subscriptionId !== "manual"
                  ? prePayment.subscriptionId
                  : undefined,
              actorUid: adminUid,
            });
          } catch (reconcileErr) {
            console.warn(
              "[PaymentService] Pre-approval cancellation reconciliation skipped/failed:",
              reconcileErr,
            );
          }
        }

        // Preference 2: Unambiguous fallback matching (only if not explicit and exactly 1 candidate matches)
        try {
          const customerInvoices =
            await accountsRepository.getInvoicesByCustomerId(
              prePayment.customerId,
            );
          const openCandidates = customerInvoices.filter(
            (inv) => inv.status === "issued" || inv.status === "overdue",
          );

          if (
            prePayment.subscriptionId &&
            prePayment.subscriptionId !== "manual"
          ) {
            const subCandidates = openCandidates.filter(
              (inv) => inv.subscriptionId === prePayment.subscriptionId,
            );
            if (subCandidates.length === 1) {
              targetInvoiceId = subCandidates[0].id;
            }
          } else if (openCandidates.length === 1) {
            targetInvoiceId = openCandidates[0].id;
          }
        } catch (err) {
          console.warn(
            "[paymentService] Could not lookup matching unpaid invoice:",
            err,
          );
        }
      }
    }

    let isDepositPayment = false;

    await runTransaction(db, async (t) => {
      const paymentRef = doc(db, "payments", paymentId);
      const paymentSnap = await t.get(paymentRef);
      if (!paymentSnap.exists()) throw new Error("Payment not found");

      const payment = paymentSnap.data() as ManualPayment;
      if (payment.status !== "pending") {
        throw new Error("This payment has already been processed or verified.");
      }

      const subRef = doc(db, "subscriptions", payment.subscriptionId);
      const subSnap = await t.get(subRef);
      if (!subSnap.exists()) {
        throw new Error("Referenced subscription not found.");
      }

      const subscription = subSnap.data();
      if (subscription.customerId && payment.customerId !== subscription.customerId) {
        throw new Error("Payment customer does not match subscription customer.");
      }
      const isDeposit = payment.purpose === "security_deposit";
      isDepositPayment = isDeposit;

      if (isDeposit) {
        if (subscription.status !== "pending_payment") {
          throw new Error("Subscription is not in a pending payment state.");
        }
        if (payment.amount !== subscription.depositAmount) {
          throw new Error(
            "Payment amount does not match required security deposit.",
          );
        }
      } else if (subscription.status === "pending_payment") {
        throw new Error("Activation requires a security deposit payment.");
      }

      let matchingInvoiceSnap: any = null;
      let matchingInvoiceRef: any = null;
      if (targetInvoiceId) {
        matchingInvoiceRef = doc(db, "invoices", targetInvoiceId);
        matchingInvoiceSnap = await t.get(matchingInvoiceRef);
        if (matchingInvoiceSnap.exists()) {
          const matchedStatus = matchingInvoiceSnap.data().status;
          if (matchedStatus === "void") {
            throw new Error("Cannot approve payment linked to a void invoice. The target invoice has been voided.");
          }
          if (matchedStatus === "draft") {
            throw new Error("Cannot approve payment linked to a draft invoice. Issue the invoice first.");
          }
          if (!["issued", "overdue", "paid"].includes(matchedStatus)) {
            throw new Error(`Cannot approve payment linked to an invoice with status '${matchedStatus}'.`);
          }
        }
      }

      // Pre-read sequential invoice counter BEFORE any transaction writes (Firestore requires all reads first).
      let receiptInvoiceCounterRef: ReturnType<typeof doc> | null = null;
      let receiptInvoiceYear = "";
      let receiptNextCount = 1;
      if (!matchingInvoiceSnap?.exists() && !isDeposit) {
        receiptInvoiceYear = getTodayInTimezone("Asia/Kolkata").slice(0, 4);
        receiptInvoiceCounterRef = doc(db, "settings", "invoiceCounters");
        const counterSnap = await t.get(receiptInvoiceCounterRef);
        const rawCounter = counterSnap.exists() ? counterSnap.data()?.[receiptInvoiceYear] : undefined;
        receiptNextCount =
          typeof rawCounter === "number" && Number.isInteger(rawCounter) && rawCounter >= 0
            ? rawCounter + 1
            : 1;
      }

      t.update(paymentRef, {
        status: "verified",
        verificationDate: serverTimestamp(),
        verifiedBy: adminUid,
        updatedAt:
          serverTimestamp() as unknown as Timestamp as unknown as Timestamp,
        verificationNotes: notes ?? null,
      });

      if (payment.invoiceId && typeof t.delete === "function") {
        t.delete(doc(db, "paymentLocks", payment.invoiceId));
      }

      const subUpdates: Record<string, any> = {
        latestPaymentId: paymentId,
        updatedAt:
          serverTimestamp() as unknown as Timestamp as unknown as Timestamp,
      };
      if (isDeposit) {
        subUpdates.status = "active";
      }
      t.update(subRef, subUpdates);

      const today = getTodayInTimezone();

      if (
        matchingInvoiceSnap?.exists() &&
        (matchingInvoiceSnap.data().status === "issued" ||
          matchingInvoiceSnap.data().status === "overdue")
      ) {
        const invData = matchingInvoiceSnap.data();
        const invTotal =
          typeof invData.totalAmount === "number"
            ? invData.totalAmount
            : (invData.subtotal || 0);
        const currentCollected =
          typeof invData.collectedAmount === "number"
            ? invData.collectedAmount
            : (invData.paidAmount || 0);
        const invTotalPaise = toPaise(invTotal);
        const newCollectedPaise = toPaise(currentCollected) + toPaise(payment.amount);
        const newCollectedAmount = fromPaise(newCollectedPaise);
        const newPaidPaise = Math.min(invTotalPaise, newCollectedPaise);
        const newPaidAmount = fromPaise(newPaidPaise);
        const isPaidInFull = newPaidPaise >= invTotalPaise;
        const confirmedRefundsPaise = Math.max(0, toPaise((invData as any).confirmedRefunds || 0));
        const remainingToRefund = fromPaise(Math.max(0, newCollectedPaise - invTotalPaise - confirmedRefundsPaise));

        t.update(matchingInvoiceRef, {
          status: isPaidInFull ? "paid" : invData.status,
          paidAmount: newPaidAmount, // Option A: strictly capped at invTotal
          collectedAmount: newCollectedAmount, // Total gross cash collected
          remainingToRefund,
          paidAt:
            isPaidInFull && !invData.paidAt
              ? (serverTimestamp() as unknown as Timestamp)
              : invData.paidAt || null,
          paymentId: payment.id,
          totalAmount: invTotal, // Ensure totalAmount present for rules
          updatedAt: serverTimestamp() as unknown as Timestamp,
        });

        (payment as any)._invoiceIdForLogging = targetInvoiceId;
        (payment as any)._persistedInvoiceNumber = invData.invoiceNumber;
        (payment as any)._invoiceTotalAmount = invTotal;
        (payment as any)._invoicePaidAmount = newPaidAmount;
        (payment as any)._invoiceRemainingBalance = fromPaise(Math.max(0, toPaise(invTotal) - toPaise(newPaidAmount)));
      } else if (
        matchingInvoiceSnap?.exists() &&
        matchingInvoiceSnap.data().status === "paid"
      ) {
        // Payment was targeted to an already settled invoice: record surplus on invoice as remainingToRefund without mutating customer wallet credit
        const invData = matchingInvoiceSnap.data();
        const invTotal =
          typeof invData.totalAmount === "number"
            ? invData.totalAmount
            : (invData.subtotal || 0);
        const currentCollected =
          typeof invData.collectedAmount === "number"
            ? invData.collectedAmount
            : (typeof invData.paidAmount === "number" ? invData.paidAmount : invTotal);
        const invTotalPaise = toPaise(invTotal);
        const newCollectedPaise = toPaise(currentCollected) + toPaise(payment.amount);
        const newCollectedAmount = fromPaise(newCollectedPaise);
        const newPaidAmount = fromPaise(Math.min(invTotalPaise, newCollectedPaise));
        const confirmedRefundsPaise = Math.max(0, toPaise((invData as any).confirmedRefunds || 0));
        const remainingToRefund = fromPaise(Math.max(0, newCollectedPaise - invTotalPaise - confirmedRefundsPaise));

        t.update(matchingInvoiceRef, {
          paidAmount: newPaidAmount,
          collectedAmount: newCollectedAmount,
          remainingToRefund,
          updatedAt: serverTimestamp() as unknown as Timestamp,
        });
        (payment as any)._invoiceIdForLogging = targetInvoiceId;
        (payment as any)._persistedInvoiceNumber = invData.invoiceNumber;
        (payment as any)._invoiceTotalAmount = invTotal;
        (payment as any)._invoicePaidAmount = newPaidAmount;
        (payment as any)._invoiceRemainingBalance = fromPaise(Math.max(0, toPaise(invTotal) - toPaise(newPaidAmount)));
      } else if (!matchingInvoiceSnap?.exists() && !isDeposit) {
        // Only create receipt invoice if no matching invoice exists and it's not a security deposit
        const invoiceId = crypto.randomUUID();
        const invoiceRef = doc(db, "invoices", invoiceId);
        if (receiptInvoiceCounterRef) {
          t.set(receiptInvoiceCounterRef, { [receiptInvoiceYear]: receiptNextCount }, { merge: true });
        }
        const invoiceNumber = `INV-${receiptInvoiceYear}-${String(receiptNextCount).padStart(5, "0")}`;

        t.set(invoiceRef, {
          id: invoiceId,
          invoiceNumber,
          customerId: payment.customerId,
          subscriptionId: payment.subscriptionId,
          lineItems: [
            {
              description: isDeposit
                ? "Security Deposit"
                : "Subscription Payment",
              quantity: 1,
              unitPrice: payment.amount,
              amount: payment.amount,
            },
          ],
          subtotal: payment.amount,
          taxRate: 0,
          taxAmount: 0,
          totalAmount: payment.amount,
          paidAmount: payment.amount,
          collectedAmount: payment.amount,
          creditApplied: 0,
          depositHeld: isDeposit ? payment.amount : 0,
          currency: "INR",
          status: "paid",
          billingPeriodStart: subscription.startDate || today,
          billingPeriodEnd: subscription.endDate || today,
          dueDate: today,
          paidAt: serverTimestamp() as unknown as Timestamp,
          paymentId: payment.id,
          createdAt: serverTimestamp() as unknown as Timestamp,
        });
        (payment as any)._invoiceIdForLogging = invoiceId;
        (payment as any)._persistedInvoiceNumber = invoiceNumber;
      }

      capturedPayment = payment;
    });

    // ── Auto-generate initial orders if activating via security deposit ──
    if (isDepositPayment) {
      try {
        const { subscriptionRepository } =
          await import("../firestore/subscriptionRepository");
        const { orderService } = await import("./orderService");
        const subscription = await subscriptionRepository.getById(
          capturedPayment.subscriptionId,
        );

        if (subscription) {
          const today = getTodayInTimezone();
          const targetDate =
            subscription.startDate <= today ? today : subscription.startDate;
          const mealTypes = (subscription.mealPreferences || []).map(
            (p) => p.mealType,
          );
          console.log(
            `[PaymentService] Subscription ${subscription.id} activated via payment. Generating orders for ${targetDate}...`,
          );
          await orderService.generateOrdersForSubscription(
            subscription,
            targetDate,
            mealTypes,
          );
        }
      } catch (err) {
        console.error(
          `[PaymentService] Failed to generate initial orders for subscription ${capturedPayment.subscriptionId}:`,
          err,
        );
      }
    }

    // ── PDF + Email (fire-and-forget, non-blocking) ──────────────────────────
    if (resolvedMeta) {
      try {
        const invoiceNumber =
          (capturedPayment as any)._persistedInvoiceNumber ||
          `INV-${Date.now()}`;
        const today = getTodayInTimezone();
        const billingMonth = capturedPayment.billingMonth ?? today.slice(0, 7);

        const invoiceTotal =
          typeof (capturedPayment as any)._invoiceTotalAmount === "number"
            ? (capturedPayment as any)._invoiceTotalAmount
            : capturedPayment.amount;
        const invoicePaidAmount =
          typeof (capturedPayment as any)._invoicePaidAmount === "number"
            ? (capturedPayment as any)._invoicePaidAmount
            : capturedPayment.amount;
        const invoiceRemainingBalance =
          typeof (capturedPayment as any)._invoiceRemainingBalance === "number"
            ? (capturedPayment as any)._invoiceRemainingBalance
            : 0;

        const invoiceData: InvoiceData = {
          invoiceNumber,
          billingMonth,
          customerName: resolvedMeta.customerName || capturedPayment.customerName,
          customerEmail: resolvedMeta.customerEmail,
          deliveryAddress: resolvedMeta.deliveryAddress,
          planName: resolvedMeta.planName,
          planTier: resolvedMeta.planTier,
          pricePerDay: resolvedMeta.pricePerDay,
          quantity: resolvedMeta.quantity || 1,
          totalAmount: invoiceTotal,
          amountPaid: invoicePaidAmount,
          remainingBalance: invoiceRemainingBalance,
          paymentMethod: capturedPayment.paymentMethod,
          referenceNumber: capturedPayment.referenceNumber,
          paymentDate: capturedPayment.paymentDate,
          approvedDate: today,
        };

        const [
          { settingsRepository },
          { generateInvoicePdf, formatInvoicePdfFilename },
        ] = await Promise.all([
          import("../firestore/settingsRepository"),
          import("@/shared/utils/generateInvoicePdf"),
        ]);
        const businessSettings = await settingsRepository
          .getBusinessSettings()
          .catch(() => null);

        const pdf = generateInvoicePdf(
          invoiceData,
          businessSettings?.companyProfile,
        );

        // Auto-download the PDF in the admin's browser with human-readable filename
        const pdfFilename = formatInvoicePdfFilename({
          customerName: resolvedMeta.customerName || capturedPayment.customerName,
          customerDisplayId:
            (resolvedMeta as any)?.customerDisplayId ||
            formatAllottedId(null, capturedPayment.customerId, "customer"),
          invoiceNumber,
        });
        pdf.save(pdfFilename);

        // Send email to customer (gracefully skips if EmailJS not configured)
        sendInvoiceEmail({
          toEmail: resolvedMeta.customerEmail,
          toName: resolvedMeta.customerName || capturedPayment.customerName,
          planName: resolvedMeta.planName,
          billingMonth: formatBillingMonthLong(billingMonth),
          totalAmount: capturedPayment.amount,
          invoiceNumber,
          paymentMethod: capturedPayment.paymentMethod.replace("_", " "),
          pdfBase64: pdf.output("datauristring").split(",")[1],
        }).catch((e) => console.warn("[paymentService] email send failed:", e));
      } catch (e) {
        console.warn(
          "[paymentService] PDF/email generation failed (non-critical):",
          e,
        );
      }
    }

    // Send notification and log audit action
    try {
      await notifyPaymentVerified(
        capturedPayment.customerId,
        paymentId,
        capturedPayment.amount,
      );
      await auditRepository.logAction(
        "payment_received",
        adminUid,
        "admin",
        resolvedAdminName,
        paymentId,
        "payment",
        {
          amount: capturedPayment.amount,
          paymentMethod: capturedPayment.paymentMethod,
          referenceNumber: capturedPayment.referenceNumber,
          purpose: capturedPayment.purpose,
          customerId: capturedPayment.customerId,
          subscriptionId: capturedPayment.subscriptionId,
          notes: notes || undefined,
          invoiceId: (capturedPayment as any)._invoiceIdForLogging || undefined,
        },
      );

      const invoiceId = (capturedPayment as any)._invoiceIdForLogging;
      if (invoiceId) {
        await notifyInvoiceGenerated(
          capturedPayment.customerId,
          invoiceId,
          capturedPayment.amount,
          capturedPayment.billingMonth ?? "N/A",
        );
        await auditRepository.logAction(
          "invoice_generated",
          adminUid,
          "admin",
          resolvedAdminName,
          invoiceId,
          "invoice",
          { amount: capturedPayment.amount },
        );
      }
    } catch (err) {
      console.warn(
        "[PaymentService] Failed to send notification or log audit:",
        err,
      );
    }

    return capturedPayment;
  }

  /**
   * Reject a pending payment.
   */
  async rejectPayment(
    paymentId: string,
    adminUid: string,
    notes?: string,
    adminName?: string,
  ): Promise<ManualPayment> {
    let capturedPayment!: ManualPayment;

    await runTransaction(db, async (t) => {
      const paymentRef = doc(db, "payments", paymentId);
      const paymentSnap = await t.get(paymentRef);
      if (!paymentSnap.exists()) throw new Error("Payment not found");

      const payment = paymentSnap.data() as ManualPayment;
      if (payment.status !== "pending") {
        throw new Error(
          `Cannot reject payment with status ${payment.status}. Only pending payments can be rejected.`,
        );
      }
      capturedPayment = payment;

      t.update(paymentRef, {
        status: "rejected",
        verificationDate: serverTimestamp(),
        verifiedBy: adminUid,
        verificationNotes: notes ?? null,
        // Preserve screenshotUrl on rejection for 90-day dispute/audit retention (pruned by monthly archive job)
        updatedAt:
          serverTimestamp() as unknown as Timestamp as unknown as Timestamp,
      });

      if (payment.invoiceId && typeof t.delete === "function") {
        t.delete(doc(db, "paymentLocks", payment.invoiceId));
      }
    });

    try {
      await auditRepository.logAction(
        "payment_rejected",
        adminUid,
        "admin",
        adminName || "Admin",
        paymentId,
        "payment",
        {
          amount: capturedPayment.amount,
          paymentMethod: capturedPayment.paymentMethod,
          referenceNumber: capturedPayment.referenceNumber,
          purpose: capturedPayment.purpose,
          customerId: capturedPayment.customerId,
          subscriptionId: capturedPayment.subscriptionId,
          reason: notes || undefined,
        },
      );
    } catch (err) {
      console.warn("[PaymentService] Failed to log audit for payment rejection:", err);
    }

    return capturedPayment;
  }
  /**
   * Triggers payment reminders for pending payments.
   */
  async sendPaymentReminders(): Promise<void> {
    const { payments } = await paymentRepository.getPaymentsPaginated(
      { status: "pending" },
      100,
    );
    const today = new Date();

    for (const payment of payments) {
      const parsedDate = parseFirestoreDate(payment.createdAt);
      if (!parsedDate) continue;
      const dueDate = new Date(parsedDate);
      dueDate.setDate(dueDate.getDate() + 3); // Grace period

      // If overdue or near due
      if (today >= dueDate) {
        try {
          await notifyPaymentReminder(
            payment.customerId,
            payment.amount,
            dueDate.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }),
          );
        } catch (err) {
          console.warn(
            `[PaymentService] Failed to send reminder for payment ${payment.id}:`,
            err,
          );
        }
      }
    }
  }
}

function formatBillingMonthLong(month: string): string {
  try {
    const [year, mo] = month.split("-");
    return new Date(parseInt(year), parseInt(mo) - 1, 1).toLocaleString(
      "en-IN",
      {
        month: "long",
        year: "numeric",
      },
    );
  } catch {
    return month;
  }
}

export const paymentService = new PaymentService();
