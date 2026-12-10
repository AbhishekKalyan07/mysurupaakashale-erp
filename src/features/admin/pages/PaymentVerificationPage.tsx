import { useState, useMemo, useRef, useId } from "react";
import { parseFirestoreDate } from "@/shared/utils/dateUtils";
import { useScrollLock } from "@/shared/hooks/useScrollLock";
import { useFocusTrap } from "@/shared/hooks/useFocusTrap";
import type { QueryDocumentSnapshot } from "firebase/firestore";
import { useQuery } from "@tanstack/react-query";
import { formatAllottedId } from "@/shared/utils/displayId";
import { userRepository } from "@/shared/services/firestore/userRepository";
import { subscriptionRepository } from "@/shared/services/firestore/subscriptionRepository";
import { mealPlanRepository } from "@/shared/services/firestore/mealPlanRepository";
import {
  useAdminPayments,
  useApprovePayment,
  useRejectPayment,
} from "@/features/customer/hooks/usePayments";
import { TableSkeleton } from "@/shared/components/feedback/SkeletonLoader";
import { ErrorState } from "@/shared/components/feedback/ErrorState";
import { EmptyState } from "@/shared/components/feedback/EmptyState";
import { PremiumCard as Card } from "@/shared/components/ui/PremiumCard";
import { HeroBanner as PageHeader } from "@/shared/components/ui/HeroBanner";
import { PremiumBadge as Badge } from "@/shared/components/ui/PremiumBadge";
import { PremiumButton as Button } from "@/shared/components/ui/PremiumButton";
import type { ManualPayment, ManualPaymentStatus } from "@/shared/types";
import {
  Search,
  CheckCircle,
  XCircle,
  Clock,
  Smartphone,
  Banknote,
  Building2,
  Receipt,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  ExternalLink,
  Image as ImageIcon,
  ChevronLeft,
  ChevronRight,
  Download,
  Calendar,
  FileArchive,
  Loader2,
  X,
} from "lucide-react";
import { format } from "date-fns";
import { toast } from "react-hot-toast";
import { getTodayInTimezone } from "@/shared/lib/date";

function isSafeScreenshotUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  if (url.startsWith("data:image/")) {
    return /^data:image\/(jpeg|png|webp|gif|jpg);base64,[A-Za-z0-9+/=]+$/.test(url);
  }
  try {
    const parsed = new URL(url);
    const isDev = import.meta.env.DEV || import.meta.env.VITE_USE_FIREBASE_EMULATORS === "true";
    if (
      isDev &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") &&
      (parsed.protocol === "http:" || parsed.protocol === "https:")
    ) {
      return true;
    }
    if (parsed.protocol !== "https:") return false;
    const hostname = parsed.hostname;
    // Must be a firebase storage URL
    return (
      hostname === "firebasestorage.googleapis.com" ||
      hostname.endsWith(".firebasestorage.app")
    );
  } catch {
    return false;
  }
}

async function downloadSingleScreenshot(payment: ManualPayment, customer?: any) {
  if (!payment.screenshotUrl || !isSafeScreenshotUrl(payment.screenshotUrl)) return;
  try {
    const { automationService } = await import("@/shared/services/firestore/automationService");
    const userMap = new Map<string, any>();
    if (customer) userMap.set(payment.customerId, customer);
    const filename = automationService.buildScreenshotFileName(payment, userMap);

    const a = document.createElement("a");
    a.href = payment.screenshotUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.success(`Downloaded ${filename}`);
  } catch (err: any) {
    toast.error(err?.message || "Failed to download screenshot");
  }
}

// ── Export Receipts Modal ──────────────────────────────────────────────────────
function ExportReceiptsModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [exportType, setExportType] = useState<"today" | "specific_date" | "last_30" | "last_90">("today");
  const [selectedDate, setSelectedDate] = useState(getTodayInTimezone());
  const [isExporting, setIsExporting] = useState(false);
  useScrollLock(isOpen);
  useFocusTrap(modalRef, isOpen, { onEscape: isExporting ? undefined : onClose });

  if (!isOpen) return null;

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const { automationService } = await import("@/shared/services/firestore/automationService");
      let filter: any = {};
      if (exportType === "today") {
        filter = { specificDate: getTodayInTimezone() };
      } else if (exportType === "specific_date") {
        filter = { specificDate: selectedDate };
      } else if (exportType === "last_30") {
        filter = { days: 30 };
      } else {
        filter = { days: 90 };
      }

      const res = await automationService.exportPaymentScreenshotsZip(filter);
      if (res.count === 0) {
        toast.error("No payment screenshots found for the selected period.");
        return;
      }

      if (res.blob) {
        const url = URL.createObjectURL(res.blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = res.filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        toast.success(`Downloaded ${res.count} receipts in ${res.filename}`);
        onClose();
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to generate receipts archive.");
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
    >
      <div
        ref={modalRef}
        className="bg-background border border-primary/20 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden"
      >
        <div className="bg-primary/5 px-6 py-4 border-b border-primary/10 flex justify-between items-center">
          <h3
            id={titleId}
            className="text-base font-bold font-sans text-primary flex items-center gap-2"
          >
            <FileArchive className="text-gold" size={20} />
            Export Payment Receipts
          </h3>
          <button
            onClick={onClose}
            aria-label="Close"
            disabled={isExporting}
            className="text-text-muted hover:text-primary p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <p className="text-xs text-text-muted font-sans leading-relaxed">
            Download actual customer payment screenshots packaged into a ZIP archive.
            Files are automatically named as <code className="bg-primary/10 px-1.5 py-0.5 rounded font-mono text-[11px] text-primary font-bold">CustomerID_CustomerName_Date.jpg</code>.
          </p>

          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-text-muted block">
              Export Range
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setExportType("today")}
                className={`px-3 py-2.5 rounded-xl text-xs font-bold border transition-all text-left flex items-center gap-2 cursor-pointer ${
                  exportType === "today"
                    ? "bg-gold/15 border-gold text-gold-dark shadow-sm"
                    : "border-primary/10 hover:bg-primary/5 text-primary"
                }`}
              >
                <Calendar size={14} className="text-gold" /> Today
              </button>
              <button
                type="button"
                onClick={() => setExportType("specific_date")}
                className={`px-3 py-2.5 rounded-xl text-xs font-bold border transition-all text-left flex items-center gap-2 cursor-pointer ${
                  exportType === "specific_date"
                    ? "bg-gold/15 border-gold text-gold-dark shadow-sm"
                    : "border-primary/10 hover:bg-primary/5 text-primary"
                }`}
              >
                <Calendar size={14} className="text-gold" /> Specific Date
              </button>
              <button
                type="button"
                onClick={() => setExportType("last_30")}
                className={`px-3 py-2.5 rounded-xl text-xs font-bold border transition-all text-left flex items-center gap-2 cursor-pointer ${
                  exportType === "last_30"
                    ? "bg-gold/15 border-gold text-gold-dark shadow-sm"
                    : "border-primary/10 hover:bg-primary/5 text-primary"
                }`}
              >
                <FileArchive size={14} className="text-gold" /> Last 30 Days
              </button>
              <button
                type="button"
                onClick={() => setExportType("last_90")}
                className={`px-3 py-2.5 rounded-xl text-xs font-bold border transition-all text-left flex items-center gap-2 cursor-pointer ${
                  exportType === "last_90"
                    ? "bg-gold/15 border-gold text-gold-dark shadow-sm"
                    : "border-primary/10 hover:bg-primary/5 text-primary"
                }`}
              >
                <FileArchive size={14} className="text-gold" /> Last 90 Days
              </button>
            </div>
          </div>

          {exportType === "specific_date" && (
            <div className="pt-2 animate-in fade-in duration-150">
              <label className="text-xs font-bold uppercase tracking-wider text-text-muted block mb-1.5">
                Select Calendar Day
              </label>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="w-full px-3 py-2 border border-primary/20 bg-background rounded-xl text-sm font-sans text-primary focus:ring-1 focus:ring-gold focus:border-gold outline-none"
              />
            </div>
          )}

          <div className="pt-4 border-t border-primary/10 flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={onClose}
              disabled={isExporting}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleExport}
              disabled={isExporting}
              className="bg-gold hover:bg-gold-dark text-black font-bold flex items-center gap-1.5 shadow-sm"
            >
              {isExporting ? (
                <>
                  <Loader2 size={14} className="animate-spin" /> Packaging ZIP...
                </>
              ) : (
                <>
                  <Download size={14} /> Download ZIP
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Payment Detail Dialog ──────────────────────────────────────────────────────
function PaymentDetailDialog({
  payment,
  onClose,
}: {
  payment: ManualPayment;
  onClose: () => void;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useScrollLock(true);
  useFocusTrap(modalRef, true, { onEscape: onClose });

  const [notes, setNotes] = useState("");
  const [confirmAction, setConfirmAction] = useState<
    "approve" | "reject" | null
  >(null);
  const approvePayment = useApprovePayment();
  const rejectPayment = useRejectPayment();

  // Fetch extra details needed for PDF / Email
  // These hooks are from `@tanstack/react-query` and standard for this project pattern

  const { data: user } = useQuery({
    queryKey: ["user", payment.customerId],
    queryFn: () => userRepository.getById(payment.customerId),
    enabled: !!payment.customerId,
  });

  const { data: subscription } = useQuery({
    queryKey: ["subscription", payment.subscriptionId],
    queryFn: () => subscriptionRepository.getById(payment.subscriptionId),
    enabled: !!payment.subscriptionId,
  });

  const { data: plan } = useQuery({
    queryKey: ["plan", subscription?.planId],
    queryFn: () => mealPlanRepository.getById(subscription!.planId),
    enabled: !!subscription?.planId,
  });

  const isLoading = approvePayment.isPending || rejectPayment.isPending;

  const handleConfirm = async () => {
    if (!confirmAction) return;
    try {
      if (confirmAction === "approve") {
        let meta;
        if (user && subscription && plan) {
          meta = {
            customerEmail: user.email,
            customerName: user.fullName,
            customerDisplayId: user.displayId || formatAllottedId(user.displayId, user.id, "customer"),
            planName: plan.name,
            planTier: plan.tier,
            deliveryAddress: `Address ID: ${subscription.deliveryAddressId}`,
            pricePerDay: subscription.pricePerDaySnapshot,
            quantity: subscription.quantity || 1,
          };
        }
        await approvePayment.mutateAsync({
          paymentId: payment.id,
          notes,
          meta,
        });
      } else {
        await rejectPayment.mutateAsync({ paymentId: payment.id, notes });
      }
      onClose();
    } catch {
      // Handled by onError callback in hook (shows toast)
    }
  };

  const parsedDate = parseFirestoreDate(payment.createdAt);
  const submittedDate = parsedDate
    ? format(parsedDate, "MMM dd, yyyy HH:mm")
    : payment.paymentDate;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 bg-primary/40 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        ref={modalRef}
        className="bg-background rounded-2xl shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto border border-primary/10"
      >
        {/* Header */}
        <div className="p-6 border-b border-primary/10 bg-primary/5">
          <div className="flex justify-between items-start">
            <div>
              <h2
                id={titleId}
                className="text-xl font-bold text-primary font-display"
              >
                Payment Details
              </h2>
              <p className="text-text-muted text-xs font-mono mt-1 bg-background px-2 py-1 rounded inline-block border border-primary/10">
                {payment.id}
              </p>
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              className="text-text-muted hover:text-red-500 transition-colors p-2 min-w-[44px] min-h-[44px] flex items-center justify-center bg-background rounded-full border border-primary/10"
            >
              <XCircle size={20} />
            </button>
          </div>
        </div>

        {/* Details */}
        <div className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-3 text-sm font-sans">
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1">
                Customer
              </div>
              <div className="font-bold text-primary text-base">
                {payment.customerName}
              </div>
              <div className="text-primary font-mono font-bold text-xs mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-primary/10 border border-primary/20">
                <span className="text-[10px] text-text-muted uppercase font-sans font-medium">ID:</span>
                {formatAllottedId(
                  user?.displayId || payment.customerDisplayId,
                  payment.customerId,
                )}
              </div>
            </div>
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1">
                Amount
              </div>
              <div className="font-bold text-gold-dark text-xl font-display">
                ₹{payment.amount.toLocaleString("en-IN")}
              </div>
            </div>
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1">
                Method
              </div>
              <div className="font-bold text-primary capitalize">
                {payment.paymentMethod.replace("_", " ")}
              </div>
            </div>
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1">
                Billing Month
              </div>
              <div className="font-bold text-primary">
                {payment.billingMonth ? payment.billingMonth : "N/A"}
              </div>
            </div>
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1">
                Payment Date
              </div>
              <div className="font-bold text-primary">
                {payment.paymentDate}
              </div>
            </div>
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1">
                Submitted On
              </div>
              <div className="font-bold text-primary">{submittedDate}</div>
            </div>
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 col-span-2 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1">
                Reference / Transaction ID
              </div>
              <div className="font-mono font-medium text-primary text-sm break-all">
                {payment.referenceNumber || (
                  <span className="text-text-muted/50 italic font-sans">
                    Not provided
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Screenshot */}
          {payment.screenshotUrl &&
            isSafeScreenshotUrl(payment.screenshotUrl) && (
              <div className="border border-primary/10 rounded-xl overflow-hidden mt-4 shadow-sm">
                <div className="bg-primary/5 px-4 py-3 border-b border-primary/10 flex justify-between items-center">
                  <span className="text-[10px] uppercase tracking-wider font-bold text-text-muted flex items-center gap-1.5">
                    <ImageIcon size={14} /> Proof of Payment
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => downloadSingleScreenshot(payment, user)}
                      className="text-primary hover:text-gold text-xs flex items-center gap-1 font-bold transition-colors cursor-pointer"
                    >
                      <Download size={12} /> Download Image
                    </button>
                    {payment.screenshotUrl.startsWith("data:") ? (
                      <button
                        type="button"
                        onClick={() => {
                          const win = window.open("", "_blank");
                          if (win) {
                            win.document.title = "Payment Proof Preview";
                            const img = win.document.createElement("img");
                            img.src = payment.screenshotUrl!;
                            img.style.maxWidth = "100%";
                            img.style.maxHeight = "100vh";
                            img.style.objectFit = "contain";
                            win.document.body.style.margin = "0";
                            win.document.body.style.display = "flex";
                            win.document.body.style.justifyContent = "center";
                            win.document.body.style.alignItems = "center";
                            win.document.body.style.backgroundColor = "#111";
                            win.document.body.appendChild(img);
                          }
                        }}
                        className="text-gold-dark hover:text-gold text-xs flex items-center gap-1 font-bold transition-colors cursor-pointer"
                      >
                        View Full Size <ExternalLink size={12} />
                      </button>
                    ) : (
                      <a
                        href={payment.screenshotUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-gold-dark hover:text-gold text-xs flex items-center gap-1 font-bold transition-colors"
                      >
                        Open Original <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                </div>
                <div className="bg-background-alt p-2 flex justify-center">
                  <img
                    src={payment.screenshotUrl}
                    alt="Payment Screenshot"
                    className="max-h-64 object-contain rounded-lg border border-primary/10"
                  />
                </div>
              </div>
            )}
          {payment.screenshotUrl &&
            !isSafeScreenshotUrl(payment.screenshotUrl) && (
              <div className="border border-red-200 bg-red-50 rounded-xl p-4 mt-4 shadow-sm text-red-700 text-sm font-sans font-medium">
                <AlertTriangle size={16} className="inline mr-2" />
                Attached payment proof URL is invalid or unsafe.
              </div>
            )}

          {payment.status !== "pending" && (
            <div
              className={`rounded-xl p-4 border shadow-sm ${payment.status === "verified" ? "bg-emerald-50 border-emerald-200" : "bg-red-50 border-red-200"}`}
            >
              <div className="text-[10px] uppercase tracking-wider font-bold mb-2 text-text-muted">
                Verification Outcome
              </div>
              <Badge
                variant={payment.status === "verified" ? "success" : "danger"}
                className="mb-2 uppercase font-bold tracking-wider px-3 py-1"
              >
                {payment.status}
              </Badge>
              {payment.verificationNotes && (
                <p className="text-primary font-medium text-sm font-sans mt-3 bg-white/50 p-3 rounded-lg border border-black/5">
                  {payment.verificationNotes}
                </p>
              )}
            </div>
          )}

          {/* Action area */}
          {payment.status === "pending" && (
            <div className="border-t border-primary/10 pt-5 mt-2">
              {!confirmAction ? (
                <>
                  <label className="block text-[10px] font-bold text-text-muted mb-2 font-sans uppercase tracking-wider">
                    Verification Notes (optional)
                  </label>
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Add any notes about this payment verification..."
                    rows={3}
                    className="w-full border border-primary/20 bg-background rounded-xl px-4 py-3 text-sm font-sans text-primary placeholder:text-text-muted/50 focus:outline-none focus:ring-2 focus:ring-gold focus:border-transparent resize-none mb-4 shadow-inner"
                  />
                  <div className="flex gap-3">
                    <Button
                      variant="secondary"
                      className="flex-1 gap-2 font-sans font-bold text-red-600 border-red-200 hover:bg-red-50 hover:border-red-300"
                      onClick={() => setConfirmAction("reject")}
                    >
                      <XCircle size={18} /> Reject
                    </Button>
                    <Button
                      variant="primary"
                      className="flex-1 gap-2 font-sans font-bold"
                      onClick={() => setConfirmAction("approve")}
                    >
                      <CheckCircle size={18} /> Approve
                    </Button>
                  </div>
                </>
              ) : (
                <div
                  className={`rounded-xl p-5 shadow-sm ${confirmAction === "approve" ? "bg-emerald-50 border border-emerald-200" : "bg-red-50 border border-red-200"}`}
                >
                  <div className="flex items-center gap-2 mb-3">
                    <AlertTriangle
                      size={20}
                      className={
                        confirmAction === "approve"
                          ? "text-emerald-700"
                          : "text-red-700"
                      }
                    />
                    <span
                      className={`font-display font-bold text-base ${confirmAction === "approve" ? "text-emerald-800" : "text-red-800"}`}
                    >
                      {confirmAction === "approve"
                        ? "Confirm Payment Approval"
                        : "Confirm Payment Rejection"}
                    </span>
                  </div>
                  <p
                    className={`text-sm font-sans mb-5 font-medium ${confirmAction === "approve" ? "text-emerald-800" : "text-red-800"}`}
                  >
                    {confirmAction === "approve"
                      ? payment.purpose === "security_deposit"
                        ? "This will verify the security deposit payment, activate the subscription, generate an invoice, and notify the customer."
                        : "This will verify the payment, settle any outstanding billing invoices, and notify the customer."
                      : "This will reject the payment. The customer will be notified."}
                  </p>
                  <div className="flex gap-3">
                    <Button
                      variant="secondary"
                      className="flex-1 font-sans font-bold bg-white/50"
                      onClick={() => setConfirmAction(null)}
                    >
                      Back
                    </Button>
                    <Button
                      variant="primary"
                      className={`flex-1 font-sans font-bold ${confirmAction === "reject" ? "!bg-red-600 hover:!bg-red-700" : ""}`}
                      onClick={handleConfirm}
                      isLoading={isLoading}
                    >
                      Confirm{" "}
                      {confirmAction === "approve" ? "Approval" : "Rejection"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Payment Row (Responsive) ───────────────────────────────────────────────────
function PaymentRow({
  payment,
  customerDisplayId,
  onSelect,
}: {
  payment: ManualPayment;
  customerDisplayId?: string | null;
  onSelect: () => void;
}) {
  const parsedDate = parseFirestoreDate(payment.createdAt);
  const dateStr = parsedDate
    ? format(parsedDate, "MMM dd, yyyy")
    : payment.paymentDate;

  const statusTone =
    payment.status === "verified"
      ? "success"
      : payment.status === "rejected"
        ? "danger"
        : "warning";

  const methodIcon =
    payment.paymentMethod === "upi" ? (
      <Smartphone size={14} />
    ) : payment.paymentMethod === "cash" ? (
      <Banknote size={14} />
    ) : (
      <Building2 size={14} />
    );

  const displayId = formatAllottedId(
    customerDisplayId || payment.customerDisplayId,
    payment.customerId,
  );

  return (
    <tr
      className="block md:table-row bg-background hover:bg-primary/5 p-4 md:p-0 space-y-3 md:space-y-0 cursor-pointer transition-colors border-b border-primary/10 last:border-0 group"
      onClick={onSelect}
    >
      <td className="flex justify-between items-center md:table-cell px-0 py-2 md:px-6 md:py-4 text-sm font-sans">
        <span className="md:hidden font-bold text-text-muted text-[10px] uppercase tracking-wider">
          Customer
        </span>
        <div className="text-right md:text-left">
          <div className="font-bold text-primary group-hover:text-gold transition-colors">
            {payment.customerName}
          </div>
          <div className="text-text-muted text-[10px] font-mono truncate max-w-[140px] mt-1 bg-background-alt inline-block px-1.5 py-0.5 rounded border border-primary/5">
            {displayId}
          </div>
        </div>
      </td>
      <td className="flex justify-between items-center md:table-cell px-0 py-2 md:px-6 md:py-4">
        <span className="md:hidden font-bold text-text-muted text-[10px] uppercase tracking-wider">
          Amount
        </span>
        <span className="font-bold text-primary font-display text-base">
          ₹{payment.amount.toLocaleString("en-IN")}
        </span>
      </td>
      <td className="flex justify-between items-center md:table-cell px-0 py-2 md:px-6 md:py-4">
        <span className="md:hidden font-bold text-text-muted text-[10px] uppercase tracking-wider">
          Method
        </span>
        <div className="text-right md:text-left flex flex-col md:block items-end md:items-start">
          <div className="flex items-center justify-end md:justify-start gap-1.5 text-primary font-bold font-sans text-xs capitalize">
            {methodIcon}
            {payment.paymentMethod.replace("_", " ")}
          </div>
          {payment.referenceNumber && (
            <div className="text-text-muted font-medium text-[10px] font-mono truncate max-w-[130px] mt-1">
              {payment.referenceNumber}
            </div>
          )}
        </div>
      </td>
      <td className="flex justify-between items-center md:table-cell px-0 py-2 md:px-6 md:py-4">
        <span className="md:hidden font-bold text-text-muted text-[10px] uppercase tracking-wider">
          Submitted
        </span>
        <div className="text-text-muted font-medium font-sans text-xs bg-background-alt px-2 py-1 rounded border border-primary/5 inline-block">
          {dateStr}
        </div>
      </td>
      <td className="flex justify-between items-center md:table-cell px-0 py-2 md:px-6 md:py-4">
        <span className="md:hidden font-bold text-text-muted text-[10px] uppercase tracking-wider">
          Status
        </span>
        <Badge
          variant={statusTone}
          className="text-[10px] uppercase font-bold tracking-wider"
        >
          {payment.status}
        </Badge>
      </td>
      <td className="flex justify-between items-center md:table-cell px-0 pt-3 md:pt-0 md:px-6 md:py-4 text-right border-t border-primary/10 md:border-0 mt-3 md:mt-0">
        <span className="md:hidden font-bold text-text-muted text-[10px] uppercase tracking-wider">
          Action
        </span>
        <div className="flex items-center gap-1 justify-end">
          {payment.screenshotUrl && (
            <button
              type="button"
              title="Download Screenshot"
              onClick={(e) => {
                e.stopPropagation();
                downloadSingleScreenshot(payment);
              }}
              className="p-1.5 rounded-lg text-text-muted hover:text-gold hover:bg-gold/10 transition-colors cursor-pointer"
            >
              <Download size={15} />
            </button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              onSelect();
            }}
            className="font-sans text-xs font-bold text-primary hover:text-gold hover:bg-gold/10"
          >
            View
          </Button>
        </div>
      </td>
    </tr>
  );
}

// ── Main Page ──────────────────────────────────────────────────────────────────
type StatusFilter = ManualPaymentStatus | "all";

const TABS: { label: string; value: StatusFilter; icon: React.ReactNode }[] = [
  { label: "All", value: "all", icon: <Receipt size={16} /> },
  { label: "Pending", value: "pending", icon: <Clock size={16} /> },
  { label: "Verified", value: "verified", icon: <CheckCircle size={16} /> },
  { label: "Rejected", value: "rejected", icon: <XCircle size={16} /> },
];

export function PaymentVerificationPage() {
  const [activeTab, setActiveTab] = useState<StatusFilter>("pending");
  const [search, setSearch] = useState("");
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState<ManualPayment | null>(
    null,
  );
  const [sortField, setSortField] = useState<"createdAt" | "amount">(
    "createdAt",
  );
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  // Pagination state
  const [pageHistory, setPageHistory] = useState<
    QueryDocumentSnapshot<ManualPayment>[]
  >([]);
  const [currentPage, setCurrentPage] = useState(0);

  const currentLastDoc =
    currentPage > 0 ? pageHistory[currentPage - 1] : undefined;

  const { data, isLoading, error, refetch } = useAdminPayments(
    activeTab,
    currentLastDoc,
  );
  const payments = data?.payments;

  // Batch-resolve customer profiles for all payments on the current page
  const uniqueCustomerIds = useMemo(() => {
    return Array.from(
      new Set(payments?.map((p) => p.customerId).filter(Boolean) || []),
    );
  }, [payments]);

  const { data: customerMap } = useQuery({
    queryKey: ["payment-customers-map", uniqueCustomerIds],
    queryFn: async () => {
      const map = new Map<string, { displayId?: string; fullName?: string }>();
      await Promise.all(
        uniqueCustomerIds.map(async (cid) => {
          try {
            const u = await userRepository.getById(cid);
            if (u) {
              map.set(cid, { displayId: u.displayId, fullName: u.fullName });
            }
          } catch {
            // Non-critical single user fetch error
          }
        }),
      );
      return map;
    },
    enabled: uniqueCustomerIds.length > 0,
    staleTime: 5 * 60_000,
  });

  const handleNextPage = () => {
    if (data?.lastDoc) {
      setPageHistory((prev) => {
        const next = [...prev];
        next[currentPage] = data.lastDoc!;
        return next;
      });
      setCurrentPage((p) => p + 1);
    }
  };

  const handlePrevPage = () => {
    setCurrentPage((p) => Math.max(0, p - 1));
  };

  const handleTabChange = (tab: StatusFilter) => {
    setActiveTab(tab);
    setPageHistory([]);
    setCurrentPage(0);
  };

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearch(e.target.value);
    setPageHistory([]);
    setCurrentPage(0);
  };

  const filtered = (payments ?? []).filter((p) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    const custDisplay = (
      customerMap?.get(p.customerId)?.displayId ||
      p.customerDisplayId ||
      ""
    ).toLowerCase();
    return (
      p.customerName.toLowerCase().includes(q) ||
      custDisplay.includes(q) ||
      p.customerId.toLowerCase().includes(q) ||
      (p.referenceNumber ?? "").toLowerCase().includes(q) ||
      p.subscriptionId.toLowerCase().includes(q)
    );
  });

  const sorted = [...filtered].sort((a, b) => {
    const mult = sortDir === "desc" ? -1 : 1;
    if (sortField === "amount") return mult * (a.amount - b.amount);
    const aTs = parseFirestoreDate(a.createdAt)?.getTime() ?? 0;
    const bTs = parseFirestoreDate(b.createdAt)?.getTime() ?? 0;
    return mult * (aTs - bTs);
  });

  const toggleSort = (field: typeof sortField) => {
    if (sortField === field) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortField(field);
      setSortDir("desc");
    }
  };

  const SortIcon = ({ field }: { field: typeof sortField }) =>
    sortField === field ? (
      sortDir === "desc" ? (
        <ChevronDown size={14} className="text-gold" />
      ) : (
        <ChevronUp size={14} className="text-gold" />
      )
    ) : null;

  if (isLoading)
    return (
      <div className="p-8">
        <TableSkeleton />
      </div>
    );
  if (error) {
    return (
      <ErrorState
        title="Could not load payments"
        description="We had trouble loading the payment records."
        onRetry={refetch}
      />
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        userName="Payment Verification"
        subtitle="Review, approve, and reject customer payment submissions"
      />

      {/* Tab bar */}
      <div className="flex gap-2 mb-4 border-b border-primary/10 pb-1 overflow-x-auto hide-scrollbar">
        {TABS.map((tab) => (
          <button
            key={tab.value}
            onClick={() => handleTabChange(tab.value)}
            className={`flex items-center gap-2 px-5 py-2.5 text-sm font-bold font-sans rounded-t-xl transition-all uppercase tracking-wider shrink-0 ${
              activeTab === tab.value
                ? "bg-background border border-b-background border-primary/10 text-gold-dark -mb-[1px] shadow-sm relative z-10"
                : "text-text-muted hover:text-primary hover:bg-primary/5"
            }`}
          >
            {tab.icon} {tab.label}
          </button>
        ))}
      </div>

      {/* Search & Export Toolbar */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between mb-6">
        <div className="relative flex-1">
          <Search
            size={16}
            className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted"
          />
          <input
            type="text"
            value={search}
            onChange={handleSearchChange}
            placeholder="Search by customer name, ID, or reference number..."
            className="w-full pl-11 pr-4 py-3.5 border border-primary/20 bg-background rounded-xl text-sm font-sans text-primary placeholder:text-text-muted font-medium focus:outline-none focus:ring-1 focus:ring-gold focus:border-gold shadow-sm transition-colors"
          />
        </div>
        <Button
          onClick={() => setIsExportModalOpen(true)}
          className="bg-primary/5 hover:bg-primary/10 text-primary border border-primary/20 font-bold px-4 py-3.5 rounded-xl text-xs uppercase tracking-wider flex items-center justify-center gap-2 shrink-0 transition-colors shadow-sm cursor-pointer"
        >
          <FileArchive size={16} className="text-gold" /> Export Receipts (.zip)
        </Button>
      </div>

      {sorted.length === 0 ? (
        <EmptyState
          icon={<Receipt size={48} className="text-primary/40" />}
          title="No payments found"
          description={
            search
              ? "No payments match your search."
              : `No ${activeTab === "all" ? "" : activeTab + " "}payments at this time.`
          }
        />
      ) : (
        <Card className="border-primary/20 p-0 overflow-hidden shadow-md">
          <div className="overflow-x-auto md:overflow-visible">
            <table className="w-full text-left text-sm block md:table font-sans">
              <thead className="hidden md:table-header-group bg-primary/5 border-b border-primary/10 text-text-muted text-[10px] font-bold uppercase tracking-wider">
                <tr>
                  <th className="px-6 py-4">Customer</th>
                  <th
                    className="px-6 py-4 cursor-pointer select-none hover:text-primary transition-colors"
                    onClick={() => toggleSort("amount")}
                  >
                    <div className="flex items-center gap-1.5">
                      Amount <SortIcon field="amount" />
                    </div>
                  </th>
                  <th className="px-6 py-4">Method</th>
                  <th
                    className="px-6 py-4 cursor-pointer select-none hover:text-primary transition-colors"
                    onClick={() => toggleSort("createdAt")}
                  >
                    <div className="flex items-center gap-1.5">
                      Submitted <SortIcon field="createdAt" />
                    </div>
                  </th>
                  <th className="px-6 py-4">Status</th>
                  <th className="px-6 py-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="block md:table-row-group divide-y divide-primary/5 bg-background">
                {sorted.map((payment) => (
                  <PaymentRow
                    key={payment.id}
                    payment={payment}
                    customerDisplayId={
                      customerMap?.get(payment.customerId)?.displayId ??
                      payment.customerDisplayId ??
                      undefined
                    }
                    onSelect={() => setSelectedPayment(payment)}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-6 py-4 border-t border-primary/10 bg-primary/5 text-xs text-text-muted font-sans font-medium flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
            <span>
              Showing <strong className="text-primary">{sorted.length}</strong>{" "}
              payment{sorted.length !== 1 ? "s" : ""} on this page
            </span>
            <div className="flex items-center gap-4">
              <Button
                variant="ghost"
                size="sm"
                onClick={handlePrevPage}
                disabled={currentPage === 0 || isLoading}
                className="font-bold text-primary hover:text-gold hover:bg-gold/10"
              >
                <ChevronLeft size={16} className="mr-1" /> Prev
              </Button>
              <span className="text-primary font-bold font-data text-xs bg-background px-3 py-1.5 rounded-lg border border-primary/10 shadow-sm">
                Page {currentPage + 1}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleNextPage}
                disabled={!data?.lastDoc || isLoading}
                className="font-bold text-primary hover:text-gold hover:bg-gold/10"
              >
                Next <ChevronRight size={16} className="ml-1" />
              </Button>
            </div>
          </div>
        </Card>
      )}

      {selectedPayment && (
        <PaymentDetailDialog
          payment={selectedPayment}
          onClose={() => setSelectedPayment(null)}
        />
      )}

      <ExportReceiptsModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
      />
    </div>
  );
}
