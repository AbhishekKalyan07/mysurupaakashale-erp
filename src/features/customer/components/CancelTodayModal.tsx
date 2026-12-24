import { useState, useRef, useId } from "react";
import { PremiumButton as Button } from "@/shared/components/ui/PremiumButton";
import { getTodayIST, getModifiableMeals } from "@/shared/utils/dateUtils";
import { toast } from "react-hot-toast";
import { extractErrorMessage } from "@/shared/utils/errorHandler";
import { X } from "lucide-react";
import { pricingService } from "@/shared/services/business/pricingService";
import { useRemoveTodayMeal } from "@/features/customer/hooks/useMySubscription";
import { useScrollLock } from "@/shared/hooks/useScrollLock";
import { useFocusTrap } from "@/shared/hooks/useFocusTrap";
import { useTranslation } from "@/shared/i18n/LanguageContext";

export function CancelTodayModal({ subscription, onClose, skipDay }: any) {
  const { t } = useTranslation();
  const modalRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useScrollLock(true);
  useFocusTrap(modalRef, true, { onEscape: onClose });

  const todayStr = getTodayIST();
  const removeTodayMeal = useRemoveTodayMeal();

  const preferredMeals = (subscription.mealPreferences || []).map(
    (p: any) => p.mealType,
  );
  const eligibleMeals = getModifiableMeals(todayStr, preferredMeals);

  const [selectedMeals, setSelectedMeals] = useState<string[]>([]);
  const [reason, setReason] = useState("");

  const handleCancel = async () => {
    if (selectedMeals.length === 0) return;
    try {
      const trimmedReason = reason.trim();
      if (skipDay && typeof skipDay.mutateAsync === "function") {
        await skipDay.mutateAsync({
          subscriptionId: subscription.id,
          date: todayStr,
          mealTypes: selectedMeals as ("breakfast" | "lunch" | "dinner")[],
          reason: trimmedReason || "Customer cancelled today's meal",
        });
      } else {
        for (const meal of selectedMeals) {
          await removeTodayMeal.mutateAsync({
            subscriptionId: subscription.id,
            mealType: meal as import("@/shared/types").MealType,
          });
        }
        if (trimmedReason) {
          try {
            const { doc, updateDoc, serverTimestamp } = await import(
              "firebase/firestore"
            );
            const { db } = await import("@/shared/lib/firebase");
            await updateDoc(
              doc(db, "subscriptions", subscription.id, "skips", todayStr),
              {
                reason: trimmedReason,
                updatedAt: serverTimestamp(),
              },
            );
          } catch (reasonErr) {
            console.warn(
              "[CancelTodayModal] Failed to persist cancellation reason:",
              reasonErr,
            );
          }
        }
      }
      toast.success(t("customer.toast.cancelRecorded"));
      onClose();
    } catch (err: any) {
      console.error("Failed to cancel today:", err);
      toast.error(extractErrorMessage(err, t("customer.toast.cancelFailed")));
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 bg-primary/40 backdrop-blur-sm flex items-center justify-center p-4 pb-safe"
    >
      <div
        ref={modalRef}
        className="relative bg-background rounded-2xl shadow-2xl max-w-sm w-full p-5 sm:p-7 border border-primary/20 max-h-[90dvh] overflow-y-auto"
      >
        <div className="flex items-center justify-between gap-2 mb-4">
          <h2
            id={titleId}
            className="text-xl sm:text-2xl font-bold font-display text-danger"
          >
            {t("customer.modal.cancelMealsTitle")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-text-muted hover:text-primary hover:bg-primary/10 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {eligibleMeals.length === 0 ? (
          <div className="mb-6">
            <p className="text-danger font-bold bg-danger/10 p-4 rounded-xl border border-danger/20 text-sm">
              It is too late to cancel any meals for today based on the cut-off
              times.
            </p>
          </div>
        ) : (
          <div className="mb-6 bg-primary/5 p-4 rounded-xl border border-primary/10">
            <p className="text-sm font-sans text-text-muted mb-4 font-medium leading-relaxed">
              Select which meals you want to cancel for today.
            </p>
            <div className="space-y-3">
              {eligibleMeals.map((meal: string) => (
                <label
                  key={meal}
                  className="flex items-center gap-3 text-sm font-sans text-primary cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selectedMeals.includes(meal)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedMeals([...selectedMeals, meal]);
                      } else {
                        setSelectedMeals(
                          selectedMeals.filter((m) => m !== meal),
                        );
                      }
                    }}
                    className="w-4 h-4 rounded border-primary/20 text-danger focus:ring-danger cursor-pointer"
                  />
                  <span className="capitalize font-bold">{meal}</span>
                </label>
              ))}
            </div>
            {(() => {
              // Meals that will still be delivered after the cancellation.
              const remainingMeals = preferredMeals.filter(
                (m: string) => !selectedMeals.includes(m),
              );
              const sortedRemaining: string[] = [];
              if (remainingMeals.includes("breakfast"))
                sortedRemaining.push("breakfast");
              if (remainingMeals.includes("lunch"))
                sortedRemaining.push("lunch");
              if (remainingMeals.includes("dinner"))
                sortedRemaining.push("dinner");

              // Remaining bill: value of meals still being delivered today.
              const remainingPrice =
                sortedRemaining.length > 0
                  ? pricingService.calculateAggregatedAmount(
                    subscription,
                    sortedRemaining.join("_"),
                    subscription.quantity || 1,
                  )
                  : 0;

              // Cancellation amount: value of the meals being cancelled via PricingService.
              const cancellationAmount =
                selectedMeals.length > 0
                  ? pricingService.calculateCancellationAmount(
                    subscription,
                    selectedMeals,
                  )
                  : 0;

              return (
                <div className="mt-4 pt-3 border-t border-primary/10 space-y-2">
                  {selectedMeals.length > 0 ? (
                    <>
                      <div className="bg-primary/10 p-3 rounded-lg flex items-center justify-between">
                        <span className="text-xs font-sans text-primary font-medium">
                          {t("customer.modal.updatedBillToday")}
                        </span>
                        <span className="font-bold font-mono text-sm text-primary">
                          ₹{remainingPrice}
                        </span>
                      </div>
                      <div className="bg-danger/10 p-3 rounded-lg flex items-center justify-between">
                        <span className="text-xs font-sans text-danger font-medium">
                          {t("customer.modal.cancellationAmount")}
                        </span>
                        <span
                          data-testid="cancellation-amount"
                          className="font-bold font-mono text-sm text-danger"
                        >
                          ₹{cancellationAmount}
                        </span>
                      </div>
                    </>
                  ) : null}
                  <p className="text-xs font-sans text-text-muted">
                    {selectedMeals.length > 0 ? (
                      <>
                        You will only be billed for delivered meals. Cancelled
                        meals are not included.
                      </>
                    ) : (
                      <span className="text-danger font-medium">
                        {t("customer.modal.selectMealToCancel")}
                      </span>
                    )}
                  </p>
                </div>
              );
            })()}
          </div>
        )}

        {eligibleMeals.length > 0 && (
          <>
            <label className="block text-xs font-bold text-primary mb-2 font-sans uppercase tracking-wider">
              {t("customer.modal.reasonLabel")}
            </label>
            <input
              type="text"
              value={reason}
              placeholder={t("customer.modal.eatingOutPlaceholder")}
              onChange={(e) => setReason(e.target.value)}
              className="w-full border border-primary/20 rounded-xl px-4 py-3 text-sm font-sans mb-8 bg-background text-primary focus:outline-none focus:border-gold focus:ring-1 focus:ring-gold shadow-sm placeholder:text-text-muted/50"
            />
          </>
        )}

        <div className="flex gap-3">
          <Button
            variant="secondary"
            className="flex-1 font-bold min-h-[44px]"
            onClick={onClose}
          >
            {t("common.close")}
          </Button>
          {eligibleMeals.length > 0 && (
            <Button
              data-testid="confirm-cancellation-button"
              className="flex-1 font-bold min-h-[44px] !bg-danger hover:!bg-danger-dark !text-white !border-danger-dark"
              onClick={handleCancel}
              isLoading={removeTodayMeal.isPending || (skipDay && skipDay.isPending)}
              disabled={selectedMeals.length === 0}
            >
              {t("customer.modal.confirmCancellation")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
