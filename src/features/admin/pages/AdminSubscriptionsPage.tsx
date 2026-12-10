import { useState, useRef, useId } from "react";
import { format } from "date-fns";
import { getTodayInTimezone } from "@/shared/lib/date";
import { useScrollLock } from "@/shared/hooks/useScrollLock";
import { useFocusTrap } from "@/shared/hooks/useFocusTrap";
import {
  Search,
  CheckCircle,
  XCircle,
  Pause,
  Play,
  AlertTriangle,
  Compass,
  ChevronDown,
  Truck,
  MoreVertical,
} from "lucide-react";
import { HeroBanner as PageHeader } from "@/shared/components/ui/HeroBanner";
import { PremiumCard as Card } from "@/shared/components/ui/PremiumCard";
import {
  PremiumBadge as Badge,
  type PremiumBadgeProps,
} from "@/shared/components/ui/PremiumBadge";
import { PremiumButton as Button } from "@/shared/components/ui/PremiumButton";
import { TableSkeleton } from "@/shared/components/feedback/SkeletonLoader";
import { ErrorState } from "@/shared/components/feedback/ErrorState";
import { EmptyState } from "@/shared/components/feedback/EmptyState";
import type { SubscriptionStatus } from "@/shared/types";
import {
  useAdminSubscriptions,
  useApproveSubscription,
  useRejectSubscription,
  usePauseSubscription,
  useResumeSubscription,
  useUpdateDeliveryPartner,
  type AdminStatusFilter,
  type SubscriptionRow,
} from "../hooks/useAdminSubscriptions";
import { NegotiatedPricingEditor } from "@/features/admin/components/NegotiatedPricingEditor";
import { useSubscriptionStats } from "@/features/customer/hooks/useMySubscription";
import { usePaymentDetail } from "@/features/customer/hooks/usePayments";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/shared/lib/queryKeys";
import { toast } from "react-hot-toast";
import { userRepository } from "@/shared/services/firestore/userRepository";
import { formatAllottedId } from "@/shared/utils/displayId";

// ── Status → badge tone ──────────────────────────────────────────────────────
const STATUS_TONE: Record<SubscriptionStatus, PremiumBadgeProps["variant"]> = {
  draft: "default",
  pending_payment: "warning",
  active: "success",
  paused: "info",
  cancelled: "danger",
  expired: "default",
};

const TABS: { label: string; value: AdminStatusFilter }[] = [
  { label: "All", value: "all" },
  { label: "Pending", value: "pending_payment" },
  { label: "Active", value: "active" },
  { label: "Paused", value: "paused" },
  { label: "Expired", value: "expired" },
  { label: "Cancelled", value: "cancelled" },
];

function formatDate(value: string | null): string {
  if (!value) return "—";
  try {
    return format(new Date(value), "MMM dd, yyyy");
  } catch {
    return value;
  }
}

function isSafeScreenshotUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith("data:image/")) {
    return /^data:image\/(jpeg|png|webp|gif|jpg);base64,[A-Za-z0-9+/=]+$/i.test(
      trimmed,
    );
  }
  return trimmed.startsWith("https://");
}

// ── Detail Dialog ────────────────────────────────────────────────────────────
function SubscriptionDetailDialog({
  subscription,
  onClose,
}: {
  subscription: SubscriptionRow;
  onClose: () => void;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [reason, setReason] = useState("");
  const [pauseStartDate, setPauseStartDate] = useState(getTodayInTimezone());
  const [pauseEndDate, setPauseEndDate] = useState("");
  const [confirmAction, setConfirmAction] = useState<
    "approve" | "reject" | "pause" | "resume" | null
  >(null);
  const [activationChoice, setActivationChoice] = useState<"paid" | "unpaid" | null>(null);
  const [selectedPaymentId, setSelectedPaymentId] = useState<string>("");
  const [confirmedUnpaid, setConfirmedUnpaid] = useState<boolean>(false);

  const [isEditingDates, setIsEditingDates] = useState(false);
  const [editStartDate, setEditStartDate] = useState(subscription.startDate || "");
  const [editEndDate, setEditEndDate] = useState(subscription.endDate || "");
  const [isSavingDates, setIsSavingDates] = useState(false);
  const [dateError, setDateError] = useState<string | null>(null);
  const [showNegotiatedEditor, setShowNegotiatedEditor] = useState(false);

  useScrollLock(true);
  useFocusTrap(modalRef, !showNegotiatedEditor, { onEscape: onClose });

  const queryClient = useQueryClient();

  const handleSaveDates = async () => {
    if (!editStartDate) {
      setDateError("Start date is required.");
      return;
    }
    if (editEndDate && editEndDate < editStartDate) {
      setDateError("End date must be on or after start date.");
      return;
    }
    setIsSavingDates(true);
    setDateError(null);
    try {
      const { subscriptionRepository } = await import(
        "@/shared/services/firestore/subscriptionRepository"
      );
      const { auditRepository } = await import(
        "@/shared/services/firestore/auditRepository"
      );
      const { getAuth } = await import("firebase/auth");

      await subscriptionRepository.update(subscription.id, {
        startDate: editStartDate,
        endDate: editEndDate || null,
      });

      const admin = getAuth().currentUser;
      if (admin) {
        await auditRepository.logAction(
          "subscription_dates_updated",
          admin.uid,
          "admin",
          admin.displayName || "Admin",
          subscription.id,
          "subscription",
          {
            previousStartDate: subscription.startDate,
            previousEndDate: subscription.endDate,
            newStartDate: editStartDate,
            newEndDate: editEndDate || null,
          },
        );
      }

      subscription.startDate = editStartDate;
      subscription.endDate = editEndDate || null;
      queryClient.invalidateQueries({ queryKey: ["subscriptions", "admin"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.subscriptions.all });
      queryClient.invalidateQueries({
        queryKey: queryKeys.subscriptions.detail(subscription.id),
      });
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
      toast.success("Subscription dates updated successfully.");
      setIsEditingDates(false);
    } catch (err: any) {
      console.error("Failed to update subscription dates:", err);
      setDateError(err.message || "Failed to update dates.");
      toast.error(err.message || "Failed to update dates.");
    } finally {
      setIsSavingDates(false);
    }
  };
  const approve = useApproveSubscription();
  const reject = useRejectSubscription();
  const pause = usePauseSubscription();
  const resume = useResumeSubscription();
  const updateDP = useUpdateDeliveryPartner();

  const { data: subStats, isLoading: isStatsLoading } = useSubscriptionStats(
    subscription.id,
    subscription.customerId,
  );
  const { data: payment } = usePaymentDetail(
    subscription.latestPaymentId ?? null,
  );

  const { data: deliveryPartners } = useQuery({
    queryKey: ["users", "delivery_partner"],
    queryFn: async () => {
      const { where } = await import("firebase/firestore");
      return userRepository.list(
        where("role", "==", "delivery_partner"),
        where("isActive", "==", true),
      );
    },
    staleTime: 5 * 60_000,
  });

  const { data: pendingPayments = [] } = useQuery({
    queryKey: ["payments", "selectable", subscription.id, subscription.customerId],
    queryFn: async () => {
      const { paymentRepository } = await import(
        "@/shared/services/firestore/paymentRepository"
      );
      const payments = await paymentRepository.getByCustomerAndSubscription(
        subscription.customerId,
        subscription.id,
      );
      return payments.filter(
        (p) =>
          p.purpose === "security_deposit" &&
          (p.status === "pending" ||
            (p.status === "verified" && p.amount === subscription.depositAmount)),
      );
    },
    enabled: confirmAction === "approve",
  });

  const isLoading =
    approve.isPending ||
    reject.isPending ||
    pause.isPending ||
    resume.isPending;

  const canApproveReject =
    subscription.status === "pending_payment" ||
    subscription.status === "draft";
  const canPause = subscription.status === "active";
  const canResume = subscription.status === "paused";

  const handleConfirm = async () => {
    if (confirmAction === "approve") {
      if (activationChoice === "paid") {
        if (!selectedPaymentId) {
          toast.error("Please select a pending payment to verify.");
          return;
        }
        await approve.mutateAsync({
          subscription,
          paymentId: selectedPaymentId,
          reason,
        });
      } else if (activationChoice === "unpaid") {
        if (!confirmedUnpaid) {
          toast.error("Please confirm activating this subscription without payment.");
          return;
        }
        await approve.mutateAsync({
          subscription,
          confirmation: { confirmedUnpaid: true },
          reason,
        });
      } else {
        toast.error("Please specify whether the customer has paid.");
        return;
      }
    } else if (confirmAction === "reject")
      await reject.mutateAsync({ subscription, reason: reason || undefined });
    else if (confirmAction === "pause") {
      const today = getTodayInTimezone();
      const shouldPauseNow = !pauseStartDate || pauseStartDate <= today;
      await pause.mutateAsync({
        subscription,
        shouldPauseNow,
        pauseStartDate: pauseStartDate || null,
        pauseEndDate: pauseEndDate || null,
      });
    } else if (confirmAction === "resume")
      await resume.mutateAsync(subscription);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 bg-primary/40 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div
        ref={modalRef}
        className="bg-background rounded-2xl shadow-2xl max-w-lg w-full max-h-[90dvh] my-auto overflow-y-auto border border-primary/10 flex flex-col"
      >
        <div className="p-4 sm:p-6 border-b border-primary/10 bg-primary/5 shrink-0">
          <div className="flex justify-between items-start">
            <div>
              <h2
                id={titleId}
                className="text-xl font-bold text-primary font-display"
              >
                Subscription Details
              </h2>
              <p className="text-text-muted text-xs font-mono mt-1 bg-background px-2 py-1 rounded inline-block border border-primary/10">
                {formatAllottedId(
                  subscription.customerDisplayId,
                  subscription.customerId,
                  "customer",
                )}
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

        <div className="p-4 sm:p-6 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm font-sans">
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 col-span-1 sm:col-span-2 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1">
                Customer
              </div>
              <div className="font-bold text-primary text-lg">
                {subscription.customerName}{" "}
                <span className="text-xs font-mono font-normal text-text-muted">
                  (
                  {formatAllottedId(
                    subscription.customerDisplayId,
                    subscription.customerId,
                    "customer",
                  )}
                  )
                </span>
              </div>
              <div className="text-text-muted text-xs font-medium">
                {subscription.customerPhone}
              </div>
              {subscription.customerAddress && (
                <div className="text-primary text-xs mt-2 p-2 bg-background rounded border border-primary/10">
                  {subscription.customerAddress}
                </div>
              )}
            </div>
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1">
                Plan & Preferences
              </div>
              <div className="font-bold text-primary">
                {subscription.planName}
              </div>
              <div className="text-text-muted text-xs font-medium capitalize">
                {subscription.planTier} · Qty {subscription.quantity}
              </div>
              {subscription.preferencesText && (
                <div className="text-primary text-[11px] mt-2 font-medium bg-background border border-primary/5 px-2 py-1 rounded inline-block">
                  {subscription.preferencesText}
                </div>
              )}
            </div>
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1">
                Price / day
              </div>
              <div className="font-bold text-gold-dark text-xl font-display">
                ₹{subscription.pricePerDaySnapshot.toLocaleString("en-IN")}
              </div>
            </div>
{/* Negotiated Pricing */}
<div className="flex justify-between items-center mt-2 col-span-1 sm:col-span-2 bg-primary/5 border border-primary/10 rounded-xl p-3.5 shadow-sm">
  <div>
    <span className="text-text-muted text-[10px] uppercase tracking-wider font-bold block">Negotiated Pricing</span>
    <span className="text-xs text-text-muted">
      {subscription.negotiatedPricing ? "Custom rate overrides active" : "Using standard catalog pricing"}
    </span>
  </div>
  <Button variant="secondary" size="xs" onClick={() => setShowNegotiatedEditor(true)} className="text-xs min-h-[36px]">
    {subscription.negotiatedPricing ? "Edit Pricing" : "+ Override"}
  </Button>
</div>
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1 flex items-center justify-between">
                <span>Start Date</span>
                {!isEditingDates && (
                  <button
                    onClick={() => setIsEditingDates(true)}
                    className="text-[10px] text-secondary font-semibold hover:underline"
                  >
                    Edit Dates
                  </button>
                )}
              </div>
              {isEditingDates ? (
                <input
                  type="date"
                  value={editStartDate}
                  onChange={(e) => {
                    setEditStartDate(e.target.value);
                    setDateError(null);
                  }}
                  className="w-full text-sm font-data border border-border rounded-lg px-2 py-1 bg-card text-text mt-1"
                />
              ) : (
                <div className="font-bold text-primary">
                  {formatDate(editStartDate || subscription.startDate)}
                </div>
              )}
            </div>
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1">
                End Date
              </div>
              {isEditingDates ? (
                <div className="space-y-1">
                  <input
                    type="date"
                    value={editEndDate}
                    onChange={(e) => {
                      setEditEndDate(e.target.value);
                      setDateError(null);
                    }}
                    className="w-full text-sm font-data border border-border rounded-lg px-2 py-1 bg-card text-text mt-1"
                  />
                  <div className="flex gap-2 mt-2">
                    <Button
                      size="sm"
                      disabled={isSavingDates}
                      onClick={handleSaveDates}
                      className="h-7 text-xs px-2"
                    >
                      {isSavingDates ? "Saving..." : "Save"}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={isSavingDates}
                      onClick={() => {
                        setEditStartDate(subscription.startDate || "");
                        setEditEndDate(subscription.endDate || "");
                        setIsEditingDates(false);
                        setDateError(null);
                      }}
                      className="h-7 text-xs px-2"
                    >
                      Cancel
                    </Button>
                  </div>
                  {dateError && (
                    <p className="text-danger text-[10px] mt-1">{dateError}</p>
                  )}
                </div>
              ) : (
                <div className="font-bold text-primary">
                  {(editEndDate || subscription.endDate)
                    ? formatDate(editEndDate || subscription.endDate)
                    : "Month-End (Rolling)"}
                </div>
              )}
            </div>

            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1">
                Security Deposit
              </div>
              <div className="font-bold text-primary text-lg font-display">
                ₹{subscription.depositAmount.toLocaleString("en-IN")}
              </div>
            </div>

            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 shadow-sm flex flex-col justify-between">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-1">
                Auto-Renew
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-primary">
                  {subscription.autoRenew !== false ? "Enabled" : "Disabled"}
                </span>
                <button
                  onClick={async () => {
                    if (
                      !confirm(
                        `Are you sure you want to ${subscription.autoRenew !== false ? "disable" : "enable"} auto-renew for this subscription?`,
                      )
                    )
                      return;
                    try {
                      const { subscriptionRepository } =
                        await import("@/shared/services/firestore/subscriptionRepository");
                      const newStatus = subscription.autoRenew === false;
                      await subscriptionRepository.update(subscription.id, {
                        autoRenew: newStatus,
                      });
                      queryClient.invalidateQueries({ queryKey: ["subscriptions", "admin"] });
                      queryClient.invalidateQueries({ queryKey: queryKeys.subscriptions.all });
                      queryClient.invalidateQueries({
                        queryKey: queryKeys.subscriptions.detail(subscription.id),
                      });
                      toast.success(
                        `Auto-renew ${newStatus ? "enabled" : "disabled"}`,
                      );
                      onClose();
                    } catch (err: any) {
                      console.error("Failed to update auto-renew", err);
                      toast.error("Failed to update: " + (err.message || "Unknown error"));
                    }
                  }}
                  className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors duration-200 ease-in-out focus:outline-none focus:ring-1 focus:ring-primary ${subscription.autoRenew !== false ? "bg-emerald-500" : "bg-gray-300"}`}
                >
                  <span
                    className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${subscription.autoRenew !== false ? "translate-x-1.5" : "-translate-x-1.5"}`}
                  />
                </button>
              </div>
            </div>

            {/* Stats */}
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 col-span-2 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-2">
                Delivery Statistics
              </div>
              {isStatsLoading ? (
                <div className="text-xs text-text-muted animate-pulse">
                  Loading stats...
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <div className="flex gap-4 text-sm font-medium">
                    <span>
                      <strong className="text-primary">
                        {subStats?.daysOrdered || 0}
                      </strong>{" "}
                      Days Delivered
                    </span>
                    <span>
                      <strong className="text-primary">
                        {subStats?.pausedDates?.length || 0}
                      </strong>{" "}
                      Paused Days
                    </span>
                  </div>
                  {subStats && subStats.pausedDates.length > 0 && (
                    <div className="text-xs text-text-muted">
                      Paused on: {subStats.pausedDates.join(", ")}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 col-span-2 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-2">
                Status
              </div>
              <div className="flex flex-col gap-3">
                <div>
                  <Badge
                    variant={STATUS_TONE[subscription.status]}
                    className="capitalize px-3 py-1 text-xs"
                  >
                    {subscription.status.replace("_", " ")}
                  </Badge>
                </div>
                {subscription.pauseStartDate && (
                  <div className="text-xs text-text-muted font-medium bg-amber-50 border border-amber-200 p-2 rounded-lg text-amber-900">
                    Pause Scheduled:{" "}
                    <strong>{formatDate(subscription.pauseStartDate)}</strong>
                    {subscription.pauseEndDate && (
                      <span>
                        {" "}
                        to{" "}
                        <strong>{formatDate(subscription.pauseEndDate)}</strong>
                      </span>
                    )}
                  </div>
                )}
                {payment?.screenshotUrl &&
                  (isSafeScreenshotUrl(payment.screenshotUrl) ? (
                    <div className="mt-2 border-t border-primary/10 pt-3">
                      <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-2">
                        Payment Screenshot
                      </div>
                      <a
                        href={payment.screenshotUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block w-full max-w-sm rounded-xl overflow-hidden shadow-sm hover:opacity-90 transition-opacity"
                      >
                        <img
                          src={payment.screenshotUrl}
                          alt="Payment"
                          className="w-full h-auto object-contain max-h-64 bg-black/5"
                        />
                      </a>
                    </div>
                  ) : (
                    <div className="mt-2 border border-red-200 bg-red-50 rounded-xl p-3 text-red-700 text-xs font-medium">
                      <AlertTriangle size={14} className="inline mr-1.5" />
                      Attached payment screenshot URL is invalid or unsafe.
                    </div>
                  ))}
              </div>
            </div>

            {/* Delivery Partner Assignment */}
            <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 col-span-2 shadow-sm">
              <div className="text-text-muted text-[10px] uppercase tracking-wider font-bold mb-2 flex items-center gap-1.5">
                <Truck size={12} /> Delivery Partner
              </div>
              <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
                <select
                  value={subscription.deliveryPartnerId || ""}
                  onChange={(e) => {
                    const value = e.target.value || null;
                    updateDP.mutate({
                      subscriptionId: subscription.id,
                      deliveryPartnerId: value,
                    });
                  }}
                  disabled={updateDP.isPending}
                  className="flex-1 w-full border border-primary/20 bg-background rounded-lg px-3 py-2 text-sm font-sans text-primary focus:outline-none focus:ring-2 focus:ring-gold focus:border-transparent"
                >
                  <option value="">Not Assigned</option>
                  {deliveryPartners?.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName || p.id}
                    </option>
                  ))}
                </select>
                {subscription.deliveryPartnerName && (
                  <Badge variant="info" className="text-[10px] shrink-0">
                    Current: {subscription.deliveryPartnerName}
                  </Badge>
                )}
              </div>
            </div>
          </div>

          {(canApproveReject || canPause || canResume) && (
            <div className="border-t border-primary/10 pt-5 mt-2">
              {!confirmAction ? (
                <>
                  {canApproveReject && (
                    <>
                      <label className="block text-[10px] font-bold text-text-muted mb-2 font-sans uppercase tracking-wider">
                        Rejection reason (optional)
                      </label>
                      <textarea
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="Add a note the customer will see if you reject this subscription..."
                        rows={2}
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
                  )}
                  {canPause && (
                    <Button
                      variant="secondary"
                      className="w-full gap-2 font-sans font-bold text-amber-600 border-amber-200 hover:bg-amber-50 hover:border-amber-300"
                      onClick={() => setConfirmAction("pause")}
                    >
                      <Pause size={18} /> Pause Subscription
                    </Button>
                  )}
                  {canResume && (
                    <Button
                      variant="primary"
                      className="w-full gap-2 font-sans font-bold"
                      onClick={() => setConfirmAction("resume")}
                    >
                      <Play size={18} /> Resume Subscription
                    </Button>
                  )}
                </>
              ) : (
                <div
                  className={`rounded-xl p-5 ${confirmAction === "approve" || confirmAction === "resume" ? "bg-emerald-50 border border-emerald-200" : confirmAction === "reject" ? "bg-red-50 border border-red-200" : "bg-amber-50 border border-amber-200"} shadow-sm`}
                >
                  <div
                    className={`flex items-center gap-2 mb-3 ${confirmAction === "approve" || confirmAction === "resume" ? "text-emerald-700" : confirmAction === "reject" ? "text-red-700" : "text-amber-700"}`}
                  >
                    <AlertTriangle size={20} />
                    <span className="font-display font-bold text-base capitalize">
                      {confirmAction === "approve" ? "Activate Subscription" : `Confirm ${confirmAction}`}
                    </span>
                  </div>

                  {confirmAction === "approve" ? (
                    <div className="space-y-4 mb-5">
                      <p className="text-sm font-semibold text-text">
                        Has the customer paid?
                      </p>

                      <div className="grid grid-cols-2 gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setActivationChoice("paid");
                            if (pendingPayments.length > 0 && !selectedPaymentId) {
                              const matched = pendingPayments.find((p) => p.subscriptionId === subscription.id) || pendingPayments[0];
                              setSelectedPaymentId(matched.id);
                            }
                          }}
                          className={`p-3 rounded-xl border text-left transition-all ${
                            activationChoice === "paid"
                              ? "border-emerald-600 bg-emerald-100/60 text-emerald-950 ring-2 ring-emerald-500 font-medium"
                              : "border-border hover:border-emerald-300 bg-surface-1 text-text"
                          }`}
                        >
                          <div className="font-bold text-sm">Yes, customer has paid</div>
                          <div className="text-xs text-text-muted mt-1">Verify matching pending payment</div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setActivationChoice("unpaid")}
                          className={`p-3 rounded-xl border text-left transition-all ${
                            activationChoice === "unpaid"
                              ? "border-amber-600 bg-amber-100/60 text-amber-950 ring-2 ring-amber-500 font-medium"
                              : "border-border hover:border-amber-300 bg-surface-1 text-text"
                          }`}
                        >
                          <div className="font-bold text-sm">No, customer has not paid</div>
                          <div className="text-xs text-text-muted mt-1">Unpaid activation with audit log</div>
                        </button>
                      </div>

                      {activationChoice === "paid" && (
                        <div className="p-3 bg-white/80 rounded-xl border border-emerald-200 space-y-2">
                          <label className="block text-xs font-bold text-emerald-900">
                            Select Payment to Verify / Link (Pending or Verified):
                          </label>
                          {pendingPayments.length === 0 ? (
                            <p className="text-xs text-red-600 font-medium">
                              No pending payments found for this customer/subscription. Please record payment first or select "No, customer has not paid".
                            </p>
                          ) : (
                            <select
                              value={selectedPaymentId}
                              onChange={(e) => setSelectedPaymentId(e.target.value)}
                              className="w-full border border-emerald-300 rounded-lg p-2 text-sm bg-white text-emerald-950 font-medium focus:ring-2 focus:ring-emerald-500"
                            >
                              <option value="">-- Choose payment --</option>
                              {pendingPayments.map((p) => (
                                <option key={p.id} value={p.id}>
                                  ₹{p.amount} ({p.paymentMethod || "manual"}) - {p.purpose || "deposit"} - Ref: {p.referenceNumber || p.id.slice(0, 8)}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      )}

                      {activationChoice === "unpaid" && (
                        <div className="p-3 bg-white/80 rounded-xl border border-amber-200 space-y-2">
                          <label className="flex items-start gap-2.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={confirmedUnpaid}
                              onChange={(e) => setConfirmedUnpaid(e.target.checked)}
                              className="mt-1 h-4 w-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                            />
                            <span className="text-xs font-bold text-amber-950 leading-snug">
                              I confirm that I am activating this subscription without receiving payment.
                            </span>
                          </label>
                          <p className="text-[11px] text-amber-800">
                            An immutable audit event (admin_subscription_unpaid_activation) will be atomically recorded in Firestore.
                          </p>
                        </div>
                      )}
                    </div>
                  ) : (
                    <p
                      className={`text-sm font-sans mb-5 font-medium ${confirmAction === "resume" ? "text-emerald-800" : confirmAction === "reject" ? "text-red-800" : "text-amber-800"}`}
                    >
                      {confirmAction === "reject" &&
                        "This cancels the subscription request and notifies the customer."}
                      {confirmAction === "pause" &&
                        "Deliveries will stop during the selected period."}
                      {confirmAction === "resume" &&
                        "Deliveries will continue as scheduled and any scheduled pauses will be cancelled."}
                    </p>
                  )}

                  {confirmAction === "pause" && (
                    <div className="flex gap-4 mb-5 text-left bg-white/50 p-4 rounded-lg border border-amber-200/50">
                      <div className="flex-1">
                        <label className="block text-[10px] font-bold text-amber-800 mb-1.5 font-sans uppercase tracking-wider">
                          Start Date
                        </label>
                        <input
                          type="date"
                          value={pauseStartDate}
                          min={getTodayInTimezone()}
                          onChange={(e) => setPauseStartDate(e.target.value)}
                          className="w-full border border-amber-200 rounded-lg px-3 py-2 text-sm font-sans focus:outline-none focus:ring-2 focus:ring-amber-400 bg-white text-amber-900"
                        />
                      </div>
                      <div className="flex-1">
                        <label className="block text-[10px] font-bold text-amber-800 mb-1.5 font-sans uppercase tracking-wider">
                          End Date (Optional)
                        </label>
                        <input
                          type="date"
                          value={pauseEndDate}
                          min={pauseStartDate || getTodayInTimezone()}
                          onChange={(e) => setPauseEndDate(e.target.value)}
                          className="w-full border border-amber-200 rounded-lg px-3 py-2 text-sm font-sans focus:outline-none focus:ring-2 focus:ring-amber-400 bg-white text-amber-900"
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex gap-3">
                    <Button
                      variant="secondary"
                      className="flex-1 font-sans font-bold bg-white/50"
                      onClick={() => {
                        setConfirmAction(null);
                        setActivationChoice(null);
                        setSelectedPaymentId("");
                        setConfirmedUnpaid(false);
                      }}
                    >
                      Back
                    </Button>
                    <Button
                      variant="primary"
                      className={`flex-1 font-sans font-bold capitalize ${confirmAction === "reject" ? "!bg-red-600 hover:!bg-red-700" : ""}`}
                      onClick={handleConfirm}
                      disabled={
                        isLoading ||
                        (confirmAction === "approve" &&
                          (activationChoice === null ||
                            (activationChoice === "paid" && (!selectedPaymentId || pendingPayments.length === 0)) ||
                            (activationChoice === "unpaid" && !confirmedUnpaid)))
                      }
                      isLoading={isLoading}
                    >
                      {confirmAction === "approve" ? "Confirm Activation" : `Confirm ${confirmAction}`}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    {showNegotiatedEditor && (
  <NegotiatedPricingEditor
    subscriptionId={subscription.id}
    existingPricing={subscription.negotiatedPricing}
    onClose={() => setShowNegotiatedEditor(false)}
  />
)}
</div>
  );
}

// ── Subscription Card (Responsive Grid) ───────────────────────────────────────────────────
function SubscriptionCardView({
  subscription,
  onSelect,
}: {
  subscription: SubscriptionRow;
  onSelect: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <Card className="p-0 overflow-visible relative group shadow-sm border-primary/10 hover:border-primary/30 transition-colors min-w-0">
      {menuOpen && (
        <div
          className="fixed inset-0 z-10"
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen(false);
          }}
        />
      )}

      <div
        className="p-3.5 flex flex-col gap-2 cursor-pointer min-h-[140px] min-w-0"
        onClick={() => {
          if (!menuOpen) onSelect();
        }}
      >
        {/* Top Header Row */}
        <div className="flex justify-between items-start">
          <div className="flex gap-2 items-center mt-1">
            <Badge
              variant={STATUS_TONE[subscription.status]}
              className="text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.5 shadow-sm"
            >
              {subscription.status.replace("_", " ")}
            </Badge>
          </div>

          <button
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen(!menuOpen);
            }}
            className="w-12 h-12 -mr-3 -mt-3 flex items-center justify-center text-text-muted hover:text-primary transition-colors z-20 relative rounded-full hover:bg-surface-2 shrink-0"
            aria-label="More actions"
          >
            <MoreVertical size={18} />
          </button>
        </div>

        {/* Overflow Menu Dropdown */}
        {menuOpen && (
          <div className="absolute top-11 right-3 z-30 bg-card border border-border shadow-xl rounded-xl w-44 overflow-hidden flex flex-col py-1">
            <button
              className="text-left px-4 py-3 text-[13px] font-semibold hover:bg-surface-2 text-text transition-colors"
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen(false);
                onSelect();
              }}
            >
              View Details
            </button>
          </div>
        )}

        {/* Name Row */}
        <div className="flex items-center gap-2 pr-6 mt-1">
          <h3 className="font-bold text-text text-[15px] leading-snug group-hover:text-primary transition-colors truncate">
            👤 {subscription.customerName}
          </h3>
          <Badge
            variant="default"
            className="font-mono text-[11px] font-bold tracking-wider px-2 py-0.5 shadow-sm bg-primary/5 text-primary border border-primary/10 shrink-0"
          >
            {formatAllottedId(
              subscription.customerDisplayId,
              subscription.customerId,
              "customer",
            )}
          </Badge>
        </div>

        {/* Contact Info Inline */}
        <div className="flex items-center gap-2 text-[11px] text-text-muted font-medium mt-0.5 min-w-0">
          <span className="flex items-center gap-1 shrink-0">
            <span className="text-[13px] leading-none">📞</span>{" "}
            {subscription.customerPhone}
          </span>
          <span className="text-border shrink-0">•</span>
          <span className="flex items-center gap-1 truncate min-w-0">
            <span className="text-[13px] leading-none shrink-0">📍</span>{" "}
            <span className="truncate">
              {subscription.customerAddress || "No address"}
            </span>
          </span>
        </div>

        {/* Chips Row (Bottom) */}
        <div className="flex gap-2 items-center mt-auto overflow-hidden pb-0.5">
          <Badge
            variant="default"
            className="text-[10px] px-1.5 py-0.5 bg-surface-2 text-text font-semibold shrink-0 whitespace-nowrap truncate max-w-[120px]"
            title={subscription.planName}
          >
            🍛 {subscription.planName}
          </Badge>

          {subscription.deliveryPartnerName ? (
            <Badge
              variant="info"
              className="text-[10px] px-1.5 py-0.5 shadow-sm text-blue-800 bg-blue-100 border border-blue-200 shrink-0 whitespace-nowrap truncate max-w-[90px]"
            >
              🚚 {subscription.deliveryPartnerName}
            </Badge>
          ) : (
            <Badge
              variant="warning"
              className="text-[10px] px-1.5 py-0.5 shadow-sm shrink-0 whitespace-nowrap"
            >
              ⚠ No Driver
            </Badge>
          )}

          <div className="text-[10px] font-semibold text-text-muted shrink-0 ml-auto mr-1 truncate">
            End: {formatDate(subscription.endDate)}
          </div>
        </div>
      </div>
    </Card>
  );
}

// ── Main Page ──────────────────────────────────────────────────────────────────
export function AdminSubscriptionsPage() {
  const [activeTab, setActiveTab] =
    useState<AdminStatusFilter>("pending_payment");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<SubscriptionRow | null>(null);

  const {
    data,
    isLoading,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useAdminSubscriptions(activeTab);

  const rows = (data?.pages.flatMap((p) => p.rows) ?? []).filter((row) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      row.customerName.toLowerCase().includes(q) ||
      row.customerPhone.toLowerCase().includes(q) ||
      row.customerId.toLowerCase().includes(q) ||
      row.planName.toLowerCase().includes(q)
    );
  });

  if (isLoading)
    return (
      <div className="p-8">
        <TableSkeleton />
      </div>
    );
  if (error) {
    return (
      <div className="space-y-8">
        <PageHeader
          userName="Subscriptions"
          subtitle="Dashboard / Subscriptions"
        />
        <ErrorState
          title="Could not load subscriptions"
          description="We had trouble loading subscription records."
          onRetry={refetch}
        />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        userName="Subscriptions"
        subtitle="Manage customer subscription plans, approvals, and status"
      />

      <div className="flex gap-2 mb-4 border-b border-primary/10 pb-1 overflow-x-auto hide-scrollbar">
        {TABS.map((tab) => (
          <button
            key={tab.value}
            onClick={() => setActiveTab(tab.value)}
            className={`shrink-0 px-5 py-2.5 text-sm font-bold font-sans rounded-t-xl transition-all uppercase tracking-wider ${
              activeTab === tab.value
                ? "bg-background border border-b-background border-primary/10 text-gold-dark -mb-[1px] shadow-sm relative z-10"
                : "text-text-muted hover:text-primary hover:bg-primary/5"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="relative">
        <Search
          size={16}
          className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted"
        />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by customer name, phone, or ID..."
          className="w-full pl-11 pr-4 py-3.5 border border-primary/20 bg-background rounded-xl text-sm font-sans text-primary placeholder:text-text-muted font-medium focus:outline-none focus:ring-1 focus:ring-gold focus:border-gold shadow-sm transition-colors"
        />
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={<Compass size={48} className="text-primary/40" />}
          title="No subscriptions found"
          description={
            search
              ? "No subscriptions match your search."
              : `No ${activeTab === "all" ? "" : activeTab.replace("_", " ") + " "}subscriptions at this time.`
          }
        />
      ) : (
        <div className="space-y-4">
          {/* Desktop Table View */}
          <Card className="p-0 overflow-hidden shadow-md border-primary/20 hidden lg:block">
            <table className="w-full text-left text-sm font-sans">
              <thead className="bg-primary/5 text-text-muted font-bold text-[10px] uppercase tracking-wider border-b border-primary/10">
                <tr>
                  <th className="px-6 py-4">Customer</th>
                  <th className="px-6 py-4">Plan Details</th>
                  <th className="px-6 py-4">Dates</th>
                  <th className="px-6 py-4">Status & Partner</th>
                  <th className="px-6 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-primary/5 bg-background">
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    className="hover:bg-primary/5 transition-colors group cursor-pointer"
                    onClick={() => setSelected(row)}
                  >
                    <td className="px-6 py-4">
                      <div className="font-bold text-primary group-hover:text-gold transition-colors text-base">
                        {row.customerName}
                      </div>
                      <div className="text-text-muted text-xs flex items-center gap-1 mt-0.5">
                        <span className="text-[13px] leading-none">📞</span>{" "}
                        {row.customerPhone}
                      </div>
                      <div className="text-[10px] text-text-muted font-mono mt-1 bg-background-alt inline-block px-1.5 py-0.5 rounded border border-primary/5">
                        {formatAllottedId(
                          row.customerDisplayId,
                          row.customerId,
                          "customer",
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="font-bold text-primary font-medium">
                        {row.planName}
                      </div>
                      <div className="text-text-muted text-xs mt-0.5 capitalize">
                        {row.planTier}
                      </div>
                      <div className="text-[10px] text-text-muted mt-0.5">
                        {row.preferencesText}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="text-xs text-primary font-medium">
                        Start: {formatDate(row.startDate)}
                      </div>
                      <div className="text-xs text-text-muted mt-0.5">
                        End: {row.endDate ? formatDate(row.endDate) : "Month-End (Rolling)"}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="mb-1.5">
                        <Badge
                          variant={STATUS_TONE[row.status]}
                          className="text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.5 shadow-sm"
                        >
                          {row.status.replace("_", " ")}
                        </Badge>
                      </div>
                      {row.deliveryPartnerName ? (
                        <Badge
                          variant="info"
                          className="text-[10px] px-1.5 py-0.5 shadow-sm text-blue-800 bg-blue-100 border border-blue-200 whitespace-nowrap"
                        >
                          🚚 {row.deliveryPartnerName}
                        </Badge>
                      ) : (
                        <Badge
                          variant="warning"
                          className="text-[10px] px-1.5 py-0.5 shadow-sm whitespace-nowrap"
                        >
                          ⚠ No Driver
                        </Badge>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(row);
                        }}
                      >
                        Manage
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          {/* Mobile / Tablet Card View */}
          <div className="grid gap-4 sm:grid-cols-2 lg:hidden">
            {rows.map((row) => (
              <SubscriptionCardView
                key={row.id}
                subscription={row}
                onSelect={() => setSelected(row)}
              />
            ))}
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-2 pt-4 border-t border-primary/10 mt-4 text-center sm:text-left">
            <span className="text-xs font-medium text-text-muted">
              Showing <strong className="text-primary">{rows.length}</strong>{" "}
              subscription{rows.length !== 1 ? "s" : ""}
            </span>
            {hasNextPage && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => fetchNextPage()}
                isLoading={isFetchingNextPage}
                className="gap-2 font-sans text-xs font-bold text-primary hover:text-gold hover:bg-gold/10"
              >
                Load more <ChevronDown size={16} />
              </Button>
            )}
          </div>
        </div>
      )}

      {selected && (
        <SubscriptionDetailDialog
          subscription={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
