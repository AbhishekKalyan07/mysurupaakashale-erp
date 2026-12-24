import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  useMySubscription,
  useSkipDay,
  useSubscriptionStats,
  useUnskipDay,
} from "../hooks/useMySubscription";
import { useMealPlans } from "../hooks/useMealPlans";
import { useCustomerAddresses } from "../hooks/useCustomerAddresses";
import { useMyPayments } from "../hooks/usePayments";
import { useAuth } from "@/features/auth/hooks/useAuth";
import type { CustomerProfile } from "@/shared/types";
import { LoadingScreen } from "@/shared/components/feedback/LoadingScreen";
import { ErrorState } from "@/shared/components/feedback/ErrorState";
import { EmptyState } from "@/shared/components/feedback/EmptyState";
import { PremiumBadge as Badge } from "@/shared/components/ui/PremiumBadge";
import { PremiumButton as Button } from "@/shared/components/ui/PremiumButton";
import { PremiumCard as Card } from "@/shared/components/ui/PremiumCard";
import { PremiumModal } from "@/shared/components/ui/PremiumModal";
import { subscriptionRepository } from "@/shared/services/firestore/subscriptionRepository";
import { toast } from "react-hot-toast";
import { extractErrorMessage } from "@/shared/utils/errorHandler";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/shared/lib/queryKeys";
import { useBusinessSettings } from "@/features/admin/hooks/useSettings";
import {
  Calendar,
  MapPin,
  Utensils,
  AlertTriangle,
  Play,
  Pause,
  Compass,
  XCircle,
  Clock,
  RotateCcw,
  PackageOpen,
} from "lucide-react";

import { ManualPaymentPanel } from "../components/ManualPaymentPanel";
import { ResumeDeliveryModal } from "../components/ResumeDeliveryModal";
import { EditSubscriptionModal } from "../components/EditSubscriptionModal";
import { PauseSubscriptionModal } from "../components/PauseSubscriptionModal";
import { PauseDeliveryModal } from "../components/PauseDeliveryModal";
import { CancelTodayModal } from "../components/CancelTodayModal";
import { AddTodayAddonModal } from "../components/AddTodayAddonModal";
import { calculateDailyPrice } from "@/shared/utils/pricing";
import { Edit2, PlusCircle } from "lucide-react";

// ── Main Page ──────────────────────────────────────────────────────────────────
import { getModifiableMeals, getTodayIST } from "@/shared/utils/dateUtils";
import { useTranslation } from "@/shared/i18n/LanguageContext";
import type { TranslationKey } from "@/shared/i18n/locales/en";

export function SubscriptionDetailsPage() {
  const { t } = useTranslation();
  const {
    data: subscription,
    isLoading: isSubLoading,
    error: subError,
    refetch: refetchSub,
  } = useMySubscription();
  const {
    data: plans,
    isLoading: isPlansLoading,
    error: plansError,
    refetch: refetchPlans,
  } = useMealPlans();
  const { addresses } = useCustomerAddresses();
  const { data: payments } = useMyPayments();
  const { data: settings, isLoading: isSettingsLoading } =
    useBusinessSettings();
  const { profile } = useAuth();
  const customerProfile = profile as CustomerProfile | null;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [updating, setUpdating] = useState(false);
  const [showPaymentPanel, setShowPaymentPanel] = useState(false);
  const [showPauseModal, setShowPauseModal] = useState(false);
  const [showCancelTodayModal, setShowCancelTodayModal] = useState(false);
  const [showAddAddonModal, setShowAddAddonModal] = useState(false);
  const [showSkipDayModal, setShowSkipDayModal] = useState(false);
  const [showResumeModal, setShowResumeModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    variant?: "primary" | "danger";
    onConfirm: () => Promise<void> | void;
  } | null>(null);

  const skipDay = useSkipDay();
  const unskipDay = useUnskipDay();
  const { data: stats } = useSubscriptionStats(
    subscription?.id,
    subscription?.customerId,
  );

  const isLoading = isSubLoading || isPlansLoading || isSettingsLoading;
  const hasError = subError || plansError;

  if (isLoading) return <LoadingScreen />;

  if (hasError) {
    return (
      <ErrorState
        title={t("customer.errorLoadingDetails")}
        description="We couldn't load your subscription details. Please try again."
        onRetry={() => {
          refetchSub();
          refetchPlans();
        }}
      />
    );
  }

  if (!subscription) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12">
        <EmptyState
          icon={<Compass size={40} className="text-ink-500" />}
          title={t("customer.noActiveSubTitle")}
          description="You don't have an active or pending meal plan subscription right now."
          action={
            <div className="flex gap-3 mt-4 w-full sm:w-auto">
              <Button
                onClick={() => navigate("/customer/plans")}
                className="uppercase tracking-wider font-semibold font-sans w-full sm:w-auto"
              >
                Browse Meal Plans
              </Button>
              <Button
                variant="secondary"
                onClick={() => navigate("/customer/orders")}
                className="uppercase tracking-wider font-semibold font-sans w-full sm:w-auto"
              >
                View Order History
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  const selectedPlan = plans?.find((p) => p.id === subscription.planId);
  const selectedAddress = addresses?.find(
    (addr) => addr.id === subscription.deliveryAddressId,
  );
  const latestPayment = payments?.find(
    (p) => p.status === "pending" && p.subscriptionId === subscription.id,
  );

  const handleLifecycleAction = async (
    action: "resume" | "cancel" | "renew",
    skipConfirm = false,
  ) => {
    if (action === "cancel" && !skipConfirm) {
      setConfirmAction({
        title: "Cancel Subscription",
        message: "Are you sure you want to cancel this subscription?",
        variant: "danger",
        onConfirm: () => handleLifecycleAction("cancel", true),
      });
      return;
    }

    setUpdating(true);
    try {
      if (action === "cancel") {
        const { subscriptionService } = await import(
          "@/shared/services/business/subscriptionService"
        );
        await subscriptionService.rejectSubscription(subscription);
        toast.success(t("customer.toast.subCancelled"));
      } else if (action === "resume") {
        const { subscriptionService } = await import(
          "@/shared/services/business/subscriptionService"
        );
        const today = getTodayIST();
        const isStarted =
          !subscription.startDate || subscription.startDate <= today;
        const isNotEnded =
          !subscription.endDate || subscription.endDate >= today;

        if (isStarted && isNotEnded) {
          const preferredMeals = (subscription.mealPreferences || []).map(
            (p) => p.mealType,
          );
          let eligibleMeals = getModifiableMeals(
            today,
            preferredMeals,
          ) as import("@/shared/types").MealType[];

          if (eligibleMeals.length > 0) {
            const { doc, getDoc, setDoc, serverTimestamp } = await import(
              "firebase/firestore"
            );
            const { db } = await import("@/shared/lib/firebase");

            try {
              const skipSnap = await getDoc(
                doc(db, "subscriptions", subscription.id, "skips", today),
              );
              if (
                skipSnap &&
                typeof skipSnap.exists === "function" &&
                skipSnap.exists()
              ) {
                const skipData =
                  typeof skipSnap.data === "function"
                    ? skipSnap.data()
                    : undefined;
                const skippedMeals = (skipData?.mealTypes || []) as string[];
                eligibleMeals = eligibleMeals.filter(
                  (m) => !skippedMeals.includes(m),
                );
              }
            } catch (skipErr) {
              console.warn(
                "[SubscriptionDetailsPage] Could not check skips on resume:",
                skipErr,
              );
            }

            if (eligibleMeals.length > 0) {
              const requestId = `${subscription.id}_${today}_${[...eligibleMeals].sort().join("_")}_${Date.now()}`;
              await setDoc(doc(db, "unskipRequests", requestId), {
                customerId: subscription.customerId,
                subscriptionId: subscription.id,
                date: today,
                mealTypes: eligibleMeals,
                status: "pending",
                createdAt: serverTimestamp(),
              });

              try {
                const { orderService } = await import(
                  "@/shared/services/business/orderService"
                );
                await orderService.restoreOrdersForUnskipDay(
                  subscription.customerId,
                  subscription.id,
                  today,
                  eligibleMeals,
                  false,
                );
              } catch (restoreErr) {
                console.warn(
                  "[SubscriptionDetailsPage] restore existing orders warning:",
                  restoreErr,
                );
              }
            }
          }
        }

        await subscriptionService.resumeSubscription(subscription);
        queryClient.invalidateQueries({
          queryKey: ["orderHistory", subscription.customerId],
        });
        queryClient.invalidateQueries({ queryKey: ["todaysOrders"] });
        queryClient.invalidateQueries({ queryKey: ["orders"] });
        toast.success(t("customer.toast.subResumed"));
      } else {
        await subscriptionRepository.update(subscription.id, {
          status: "pending_payment",
        });
        toast.success(t("customer.toast.subRenewQueued"));
      }
      queryClient.invalidateQueries({
        queryKey: queryKeys.subscriptions.active(subscription.customerId),
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.payments.all,
      });
    } catch (err: unknown) {
      console.error("Failed to update subscription status:", err);
      toast.error(extractErrorMessage(err, t("customer.toast.subUpdateFailed")));
    } finally {
      setUpdating(false);
    }
  };

  const getStatusBadgeVariant = (
    status: string,
  ): any | any | "default" | any => {
    switch (status) {
      case "active":
        return "success";
      case "pending_payment":
        return "warning";
      case "paused":
        return "default";
      case "cancelled":
      case "expired":
        return "danger";
      default:
        return "default";
    }
  };

  const estimatedMonthly =
    calculateDailyPrice(subscription) * (subscription.quantity || 1) * 30;
  const securityDeposit = settings?.pricing.securityDepositAmount ?? 1000;

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-8">
        <div>
          <span className="text-xs uppercase font-sans tracking-widest text-ink-500 font-semibold">
            {t("customer.manageSubscription")}
          </span>
          <h1 className="text-3xl font-serif font-bold text-ink-900 mt-1">
            {selectedPlan?.name || t("customer.mealPlanSubscription")}
          </h1>
        </div>
        <Badge
          variant={
            subscription.status === "pending_payment" && latestPayment
              ? "warning"
              : getStatusBadgeVariant(subscription.status)
          }
          className="capitalize font-sans text-sm px-3 py-1 font-semibold flex items-center gap-1.5"
        >
          {subscription.status === "pending_payment" && latestPayment ? (
            <>
              <Clock size={16} /> {t("customer.approvalPending")}
            </>
          ) : (
            t(`status.${subscription.status}` as TranslationKey)
          )}
        </Badge>
      </div>

      {/* Pending Payment Banner */}
      {subscription.status === "pending_payment" && (
        <>
          {latestPayment ? (
            <Card className="border-2 border-blue-400 bg-blue-50/50 p-6 mb-8 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
              <div className="flex items-start gap-4">
                <Clock className="text-blue-600 shrink-0 mt-1" size={22} />
                <div>
                  <h2 className="text-ink-900 font-bold font-sans text-base">
                    {t("customer.paymentUnderVerification")}
                  </h2>
                  <p className="text-ink-600 font-sans text-sm mt-1">
                    Your payment of <strong>₹{latestPayment.amount}</strong> via{" "}
                    <strong className="capitalize">
                      {latestPayment.paymentMethod.replace("_", " ")}
                    </strong>{" "}
                    is being verified by our team. This usually takes up to 24
                    hours.
                  </p>
                </div>
              </div>
              <Badge variant="info" className="shrink-0 font-sans">
                Pending Verification
              </Badge>
            </Card>
          ) : (
            !showPaymentPanel && (
              <Card className="border-2 border-amber-500 bg-amber-50/50 p-6 mb-8 flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
                <div className="flex items-start gap-4">
                  <AlertTriangle
                    className="text-amber-600 shrink-0 mt-1"
                    size={24}
                  />
                  <div>
                    <h2 className="text-ink-900 font-bold font-sans text-lg">
                      Initial Security Deposit Pending
                    </h2>
                    <p className="text-ink-600 font-sans text-sm mt-1">
                      Your subscription is created. Please pay the initial
                      security deposit of <strong>₹{securityDeposit}</strong>{" "}
                      via UPI, cash, or bank transfer and submit the details
                      below to activate your meal deliveries. Your monthly usage
                      bills will be generated at the end of each month.
                    </p>
                  </div>
                </div>
                <Button
                  onClick={() => setShowPaymentPanel(true)}
                  className="w-full md:w-auto font-sans font-semibold uppercase tracking-wider text-xs px-6 py-3 shrink-0"
                >
                  Submit Payment Details
                </Button>
              </Card>
            )
          )}

          {showPaymentPanel && (
            <ManualPaymentPanel
              subscriptionId={subscription.id}
              amount={securityDeposit}
              purpose={
                subscription.status === "pending_payment"
                  ? "security_deposit"
                  : "usage"
              }
              onClose={() => setShowPaymentPanel(false)}
            />
          )}
        </>
      )}

      {/* Scheduled Pause Banner */}
      {subscription.pauseStartDate && (
        <Card className="border-2 border-emerald-400 bg-emerald-50/50 p-4 mb-8 flex flex-col sm:flex-row items-start sm:items-center gap-4">
          <Pause className="text-emerald-600 shrink-0 sm:mt-0" size={20} />
          <div>
            <h2 className="text-ink-900 font-bold font-sans text-sm">
              {subscription.status === "paused"
                ? t("customer.subscriptionPaused")
                : t("customer.pauseScheduled")}
            </h2>
            <p className="text-ink-600 font-sans text-xs mt-0.5">
              {subscription.status === "paused"
                ? t("customer.subPausedDesc")
                : t("customer.subPauseScheduledDesc", {
                    date: subscription.pauseStartDate,
                  })}
              {subscription.pauseEndDate && (
                <span>
                  {" "}
                  {t("customer.subAutoResumeNote", {
                    date: subscription.pauseEndDate,
                  })}
                </span>
              )}
            </p>
          </div>
          <Button
            onClick={() =>
              subscription.status === "paused"
                ? setShowResumeModal(true)
                : handleLifecycleAction("resume")
            }
            disabled={updating}
            variant="secondary"
            className="w-full sm:w-auto sm:ml-auto text-xs px-4 py-2 font-sans font-semibold"
          >
            {subscription.status === "paused"
              ? t("customer.resumeNow")
              : t("customer.cancelScheduledPause")}
          </Button>
        </Card>
      )}

      <div className="grid md:grid-cols-3 gap-8">
        <div className="md:col-span-2 space-y-6">
          {/* Meal Choices */}
          <Card className="p-6 border-rice-300">
            <h3 className="text-ink-900 font-bold font-sans text-lg border-b border-rice-200 pb-3 mb-4 flex items-center gap-2">
              <Utensils className="text-emerald-600" size={20} /> Chosen Meal
              Preferences
            </h3>
            <div className="space-y-4">
              {(subscription.mealPreferences || []).map((pref) => {
                const slot = selectedPlan?.mealSlots?.find(
                  (s) => s.mealType === pref.mealType,
                );
                const option = slot?.options.find(
                  (o) => o.id === pref.selectedOptionId,
                );

                return (
                  <div
                    key={pref.mealType}
                    className="flex flex-col sm:flex-row gap-1.5 sm:gap-4 p-3 bg-rice-50 rounded-lg"
                  >
                    <span className="capitalize font-sans font-bold text-ink-700 sm:min-w-[100px]">
                      {pref.mealType}
                    </span>
                    <div className="font-sans text-ink-600 text-sm">
                      {slot?.isCustomerSelectable ? (
                        option ? (
                          <div>
                            <span className="font-semibold text-ink-900">
                              {option.label}
                            </span>
                            <div className="text-ink-500 text-xs mt-1">
                              Includes: {option.items.join(", ")}
                            </div>
                          </div>
                        ) : (
                          <span className="text-rose-600 font-semibold">
                            Not Selected
                          </span>
                        )
                      ) : (
                        <div>
                          <span className="font-semibold text-stone-950">
                            Daily Rotating Menu
                          </span>
                          <p className="text-ink-500 text-xs mt-1">
                            Different traditional dish published daily by the
                            kitchen.
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Delivery Address */}
          <Card className="p-6 border-rice-300">
            <h3 className="text-ink-900 font-bold font-sans text-lg border-b border-rice-200 pb-3 mb-4 flex items-center gap-2">
              <MapPin className="text-emerald-600" size={20} /> Delivery Address
            </h3>
            {selectedAddress ? (
              <div className="font-sans">
                <span className="font-semibold text-ink-900 px-2 py-0.5 bg-rice-100 rounded text-xs">
                  {selectedAddress.label}
                </span>
                <p className="text-ink-700 mt-2 text-sm">
                  {selectedAddress.line1}
                  {selectedAddress.line2 && `, ${selectedAddress.line2}`}
                </p>
                <p className="text-ink-700 text-sm">
                  {selectedAddress.city}, {selectedAddress.state} -{" "}
                  {selectedAddress.pincode}
                </p>
                <p className="text-xs text-ink-500 mt-3 flex items-center gap-1.5">
                  <Clock size={12} /> Zone Code:{" "}
                  {customerProfile?.zoneId ||
                    subscription.zoneId ||
                    "Unassigned"}
                </p>
              </div>
            ) : (
              <p className="text-ink-500 text-sm font-sans italic">
                Address details unavailable. Address ID:{" "}
                {subscription.deliveryAddressId}
              </p>
            )}
          </Card>
        </div>

        {stats?.skips && stats.skips.length > 0 && (
          <Card className="p-6 border-rice-300 md:col-span-2">
            <h3 className="text-ink-900 font-bold font-sans text-lg border-b border-rice-200 pb-3 mb-4 flex items-center gap-2">
              <Calendar className="text-danger" size={20} /> Skipped & Cancelled
              Meals
            </h3>
            <div className="space-y-3">
              {stats.skips.map((skip: any) => {
                const validMealsToUnskip = getModifiableMeals(
                  skip.date,
                  skip.mealTypes || [],
                );

                return (
                  <div
                    key={skip.date}
                    className="flex flex-col sm:flex-row justify-between items-start sm:items-center p-3 bg-danger/5 border border-danger/10 rounded-lg"
                  >
                    <div>
                      <span className="font-bold text-ink-900 font-sans">
                        {skip.date}
                      </span>
                      <p className="text-xs text-ink-500 mt-1 capitalize">
                        Meals: {(skip.mealTypes || []).join(", ")}
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 mt-2 sm:mt-0">
                      {skip.reason && (
                        <span className="text-xs text-ink-600 bg-white px-2 py-1 rounded border border-rice-200">
                          Reason: {skip.reason}
                        </span>
                      )}
                      {validMealsToUnskip.length > 0 && (
                        <Button
                          variant="secondary"
                          size="sm"
                          isLoading={
                            unskipDay.isPending &&
                            unskipDay.variables?.date === skip.date
                          }
                          onClick={() => {
                            const mealText =
                              validMealsToUnskip.length ===
                                skip.mealTypes.length
                                ? "this day"
                                : validMealsToUnskip.join(" and ");
                            setConfirmAction({
                              title: "Undo Skip",
                              message: `Are you sure you want to undo the skip for ${mealText} on ${skip.date}?`,
                              variant: "primary",
                              onConfirm: () => {
                                unskipDay.mutate(
                                  {
                                    subscriptionId: subscription.id,
                                    date: skip.date,
                                    mealTypes: validMealsToUnskip as (
                                      "breakfast" | "lunch" | "dinner"
                                    )[],
                                  },
                                  {
                                    onSuccess: () => {
                                      toast.success(
                                        `Successfully unskipped ${skip.date}`,
                                      );
                                    },
                                    onError: (error: unknown) => {
                                      toast.error(
                                        `Failed to unskip: ${extractErrorMessage(error, "Unknown error")}`,
                                      );
                                    },
                                  },
                                );
                              },
                            });
                          }}
                        >
                          Undo Skip
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        )}

        {/* Right column: Billing + Actions */}
        <div className="space-y-6">
          <Card className="p-6 border-rice-300 bg-rice-50/50">
            <h3 className="text-ink-900 font-bold font-sans text-lg border-b border-rice-200 pb-3 mb-4">
              Billing Summary
            </h3>
            <div className="space-y-3 font-sans text-sm">
              <div className="flex justify-between text-ink-600">
                <span>Plan price per day:</span>
                <span className="font-semibold text-ink-900">
                  ₹{calculateDailyPrice(subscription)}
                </span>
              </div>
              <div className="flex justify-between text-ink-600">
                <span>Billing cycle:</span>
                <span className="capitalize text-ink-900 font-semibold">
                  {subscription.billingCycle}
                </span>
              </div>
              <div className="flex justify-between text-ink-600 items-center">
                <span>Start Date:</span>
                <span className="text-stone-950 font-semibold flex items-center gap-1">
                  <Calendar size={14} className="text-ink-500" />{" "}
                  {subscription.startDate}
                </span>
              </div>
              <div className="flex justify-between text-ink-600 items-center">
                <span>Current Cycle:</span>
                <span className="text-stone-950 font-semibold text-xs">
                  {subscription.startDate} to {subscription.endDate || "Month-End"}
                </span>
              </div>
              <div className="border-t border-rice-300 pt-3 flex justify-between font-bold text-stone-950 text-base">
                <span>Estimated usage per month:</span>
                <span>₹{estimatedMonthly}</span>
              </div>
              <div className="flex justify-between font-bold text-stone-950 text-base">
                <span>Security Deposit Paid:</span>
                <span>₹{securityDeposit}</span>
              </div>

              <div className="border-t border-rice-300 pt-3 mt-3 flex items-center gap-3">
                <div className="flex items-center justify-center min-w-[44px] min-h-[44px]">
                  <button
                    onClick={() => {
                      const nextAutoRenew = subscription.autoRenew === false;
                      setConfirmAction({
                        title: nextAutoRenew
                          ? t("customer.enableAutoRenewTitle")
                          : t("customer.disableAutoRenewTitle"),
                        message: nextAutoRenew
                          ? t("customer.enableAutoRenewConfirm")
                          : t("customer.disableAutoRenewConfirm"),
                        variant: "primary",
                        onConfirm: async () => {
                          try {
                            await subscriptionRepository.update(
                              subscription.id,
                              { autoRenew: nextAutoRenew },
                            );
                            queryClient.invalidateQueries({
                              queryKey: queryKeys.subscriptions.active(
                                subscription.customerId,
                              ),
                            });
                            toast.success(
                              nextAutoRenew
                                ? t("customer.toast.autoRenewEnabled")
                                : t("customer.toast.autoRenewDisabled"),
                            );
                          } catch (err: unknown) {
                            toast.error(
                              extractErrorMessage(
                                err,
                                t("customer.toast.autoRenewFailed"),
                              ),
                            );
                          }
                        },
                      });
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 ${subscription.autoRenew !== false ? "bg-emerald-600" : "bg-rice-300"}`}
                    role="switch"
                    aria-checked={subscription.autoRenew !== false}
                    aria-label={t("customer.toggleAutoRenew")}
                  >
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${subscription.autoRenew !== false ? "translate-x-5" : "translate-x-0.5"}`}
                    />
                  </button>
                </div>
                <div>
                  <h3 className="font-sans font-bold text-ink-800 text-sm">
                    {t("customer.autoRenew")}
                  </h3>
                  <p className="text-ink-500 text-[10px] font-sans mt-0.5">
                    {subscription.autoRenew !== false
                      ? t("customer.autoRenewOnDesc")
                      : t("customer.autoRenewOffDesc")}
                  </p>
                </div>
              </div>
            </div>
          </Card>

          {/* Actions */}
          {subscription.status !== "pending_payment" && (
            <Card className="p-6 border-rice-300">
              <h3 className="font-bold font-sans text-sm uppercase tracking-wider mb-4 text-ink-500">
                Actions
              </h3>
              <div className="space-y-3">
                <Button
                  onClick={() => navigate("/customer/orders")}
                  disabled={updating}
                  className="w-full justify-start gap-2.5 font-sans font-semibold min-h-[44px] py-2.5 bg-ink-900 hover:bg-ink-800 text-white border-transparent"
                >
                  <PackageOpen size={16} /> View Order History
                </Button>
                {subscription.status === "active" && (
                  <>
                    <Button
                      onClick={() => setShowEditModal(true)}
                      disabled={updating}
                      variant="secondary"
                      className="w-full justify-start gap-2.5 font-sans font-semibold min-h-[44px] py-2.5"
                    >
                      <Edit2 size={16} /> Edit Preferences
                    </Button>
                    <Button
                      data-testid="add-addon-button-sub-details"
                      onClick={() => setShowAddAddonModal(true)}
                      disabled={updating}
                      variant="secondary"
                      className="w-full justify-start gap-2.5 text-gold-dark border-gold/30 hover:bg-gold/10 font-sans font-semibold min-h-[44px] py-2.5"
                    >
                      <PlusCircle size={16} /> {t("customer.addAddon")}
                    </Button>
                    <Button
                      onClick={() => setShowCancelTodayModal(true)}
                      disabled={updating}
                      variant="secondary"
                      className="w-full justify-start gap-2.5 text-danger border-danger/20 hover:bg-danger/10 hover:text-danger hover:border-danger/30 font-sans font-semibold min-h-[44px] py-2.5"
                    >
                      <XCircle size={16} /> {t("customer.cancelToday")}
                    </Button>
                    <Button
                      onClick={() => setShowSkipDayModal(true)}
                      disabled={updating}
                      variant="secondary"
                      className="w-full justify-start gap-2.5 font-sans font-semibold min-h-[44px] py-2.5"
                    >
                      <Calendar size={16} /> {t("customer.skipADay")}
                    </Button>
                    <Button
                      onClick={() => setShowPauseModal(true)}
                      disabled={updating}
                      variant="secondary"
                      className="w-full justify-start gap-2.5 text-amber-800 border-amber-300 hover:bg-amber-50 font-sans font-semibold min-h-[44px] py-2.5"
                    >
                      <Pause size={16} /> {t("customer.pauseSubscription")}
                    </Button>
                  </>
                )}
                {subscription.status === "paused" && (
                  <Button
                    onClick={() => setShowResumeModal(true)}
                    disabled={updating}
                    className="w-full justify-start gap-2.5 font-sans font-semibold min-h-[44px] py-2.5"
                  >
                    <Play size={16} /> {t("customer.resumeSubscription")}
                  </Button>
                )}
                {subscription.status !== "cancelled" &&
                  subscription.status !== "expired" && (
                    <Button
                      onClick={() => handleLifecycleAction("cancel")}
                      disabled={updating}
                      variant="secondary"
                      className="w-full justify-start gap-2.5 text-rose-600 border-rose-200 hover:bg-rose-50 hover:text-rose-700 font-sans font-semibold min-h-[44px] py-2.5"
                    >
                      <XCircle size={16} /> {t("customer.cancelSubscription")}
                    </Button>
                  )}
                {(subscription.status === "cancelled" ||
                  subscription.status === "expired") && (
                    <Button
                      onClick={() => handleLifecycleAction("renew")}
                      disabled={updating}
                      className="w-full justify-start gap-2.5 font-sans font-semibold py-2.5"
                    >
                      <RotateCcw size={16} /> {t("customer.renewSubscription")}
                    </Button>
                  )}
              </div>
            </Card>
          )}
        </div>
      </div>

      {/* Pause Modal */}
      {showPauseModal && (
        <PauseSubscriptionModal
          subscription={subscription}
          onClose={() => setShowPauseModal(false)}
        />
      )}

      {showCancelTodayModal && (
        <CancelTodayModal
          subscription={subscription}
          onClose={() => setShowCancelTodayModal(false)}
          skipDay={skipDay}
        />
      )}

      {showAddAddonModal && (
        <AddTodayAddonModal
          subscription={subscription}
          onClose={() => setShowAddAddonModal(false)}
        />
      )}

      {showSkipDayModal && (
        <PauseDeliveryModal
          subscription={subscription}
          onClose={() => setShowSkipDayModal(false)}
          skipDay={skipDay}
        />
      )}

      {showResumeModal && (
        <ResumeDeliveryModal
          subscription={subscription}
          onClose={() => setShowResumeModal(false)}
        />
      )}

      {showEditModal && selectedPlan && (
        <EditSubscriptionModal
          subscription={subscription}
          plan={selectedPlan}
          onClose={() => setShowEditModal(false)}
        />
      )}

      <PremiumModal
        isOpen={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        title={confirmAction?.title || "Confirm Action"}
      >
        <div className="space-y-4">
          <p className="text-sm text-ink-700">{confirmAction?.message}</p>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => setConfirmAction(null)}
            >
              Cancel
            </Button>
            <Button
              variant={confirmAction?.variant || "primary"}
              onClick={async () => {
                const fn = confirmAction?.onConfirm;
                setConfirmAction(null);
                if (fn) await fn();
              }}
            >
              Confirm
            </Button>
          </div>
        </div>
      </PremiumModal>
    </div>
  );
}
