import { useState, useRef, useId } from "react";
import { useQueryClient, useMutation } from "@tanstack/react-query";
import { toast } from "react-hot-toast";
import { extractErrorMessage } from "@/shared/utils/errorHandler";
import { XCircle } from "lucide-react";
import { PremiumButton as Button } from "@/shared/components/ui/PremiumButton";
import { PremiumCard as Card } from "@/shared/components/ui/PremiumCard";
import { subscriptionRepository } from "@/shared/services/firestore/subscriptionRepository";
import { queryKeys } from "@/shared/lib/queryKeys";
import { useScrollLock } from "@/shared/hooks/useScrollLock";
import { useFocusTrap } from "@/shared/hooks/useFocusTrap";
import type { Subscription, MealPlan, MealPreference } from "@/shared/types";
import { useTranslation } from "@/shared/i18n/useTranslation";

interface EditSubscriptionModalProps {
  subscription: Subscription;
  plan: MealPlan;
  onClose: () => void;
}

export function EditSubscriptionModal({
  subscription,
  plan,
  onClose,
}: EditSubscriptionModalProps) {
  const { t } = useTranslation();
  const modalRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useScrollLock(true);
  useFocusTrap(modalRef, true, { onEscape: onClose });

  const queryClient = useQueryClient();
  const [quantity, setQuantity] = useState(subscription.quantity || 1);
  const enabledMeals: Record<string, boolean> = {
    breakfast: subscription.mealPreferences.some(
      (p) => p.mealType === "breakfast",
    ),
    lunch: subscription.mealPreferences.some((p) => p.mealType === "lunch"),
    dinner: subscription.mealPreferences.some((p) => p.mealType === "dinner"),
  };

  const getDefaultOptionId = (type: "lunch" | "dinner"): string | null => {
    const existing = subscription.mealPreferences.find(
      (p) => p.mealType === type,
    )?.selectedOptionId;
    if (existing) return existing;
    const firstActive = plan.mealSlots
      ?.find((s) => s.mealType === type)
      ?.options?.find(
        (o) => o.isActive !== false && o.isCustomerSelectable !== false,
      )?.id;
    return firstActive || null;
  };
  const [lunchOptionId, setLunchOptionId] = useState<string | null>(() =>
    getDefaultOptionId("lunch"),
  );
  const [dinnerOptionId, setDinnerOptionId] = useState<string | null>(() =>
    getDefaultOptionId("dinner"),
  );

  let calculatedDailyPrice = subscription.pricePerDaySnapshot || 0;
  if (!calculatedDailyPrice) {
    if (plan.pricingMatrix) {
      const activeMeals = [];
      if (enabledMeals.breakfast) activeMeals.push("breakfast");
      if (enabledMeals.lunch) activeMeals.push("lunch");
      if (enabledMeals.dinner) activeMeals.push("dinner");
      const key = activeMeals.join("_") as keyof typeof plan.pricingMatrix;
      calculatedDailyPrice = plan.pricingMatrix[key] || plan.pricePerDay;
    } else {
      calculatedDailyPrice = plan.pricePerDay;
    }
  }

  const buildNextPreferences = (): MealPreference[] =>
    subscription.mealPreferences.map((pref) => {
      if (pref.mealType === "lunch") {
        return { mealType: "lunch", selectedOptionId: lunchOptionId || null };
      }
      if (pref.mealType === "dinner") {
        return { mealType: "dinner", selectedOptionId: dinnerOptionId || null };
      }
      return { mealType: pref.mealType, selectedOptionId: null };
    });

  const hasQuantityChange = quantity !== (subscription.quantity || 1);
  const hasMealPrefsChange = (() => {
    const nextPrefs = buildNextPreferences();
    if (nextPrefs.length !== subscription.mealPreferences.length) return true;
    return nextPrefs.some(
      (p, i) =>
        p.mealType !== subscription.mealPreferences[i].mealType ||
        (p.selectedOptionId || null) !==
        (subscription.mealPreferences[i].selectedOptionId || null),
    );
  })();
  const hasChanges = hasQuantityChange || hasMealPrefsChange;

  const updateMutation = useMutation({
    mutationFn: async () => {
      // Preserve enrolled meal slot structure; omit unchanged mealPreferences so
      // quantity-only edits don't fail rules if a prior option was later deactivated.
      const updates: {
        quantity?: number;
        mealPreferences?: MealPreference[];
      } = {};
      if (hasQuantityChange) {
        updates.quantity = quantity;
      }
      if (hasMealPrefsChange) {
        updates.mealPreferences = buildNextPreferences();
      }

      await subscriptionRepository.update(subscription.id, updates);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.subscriptions.active(subscription.customerId),
      });
      toast.success(t("customer.toast.subUpdated"));
      onClose();
    },
    onError: (err: unknown) => {
      toast.error(extractErrorMessage(err, t("customer.toast.subUpdateFailed")));
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasChanges) {
      toast.success(t("customer.toast.noChanges"));
      onClose();
      return;
    }
    updateMutation.mutate();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 pb-safe"
    >
      <Card
        ref={modalRef}
        className="max-w-xl w-full bg-white p-4 sm:p-6 relative max-h-[90dvh] overflow-y-auto"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label={t("common.close")}
          className="absolute top-2 right-2 sm:top-4 sm:right-4 text-ink-500 hover:text-ink-600 min-w-[44px] min-h-[44px] flex items-center justify-center transition-colors"
        >
          <XCircle size={20} />
        </button>
        <h2
          id={titleId}
          className="text-xl font-bold font-display text-ink-900 mb-2"
        >
          {t("customer.modal.editPlanTitle")}
        </h2>
        <p className="text-ink-600 text-sm font-sans mb-6">
          Update your meal count or swap dish options for your enrolled meals.
          To add or remove meal slots, please contact support.
        </p>

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="flex justify-between items-center bg-rice-50 p-3 sm:p-4 rounded-xl border border-rice-200">
            <h3 className="font-sans font-bold text-ink-800 text-sm">
              {t("customer.modal.numberOfPeople")}
            </h3>
            <div className="flex items-center gap-2 bg-rice-100 rounded-lg p-1 border border-rice-300">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                className="w-11 h-11 min-w-[44px] min-h-[44px] bg-white rounded-lg shadow-sm text-ink-700 font-bold flex items-center justify-center text-lg transition-colors active:bg-rice-200"
                aria-label={t("common.decreaseQty")}
              >
                -
              </button>
              <span className="text-sm font-bold w-10 text-center">
                {quantity}
              </span>
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.min(10, q + 1))}
                className="w-11 h-11 min-w-[44px] min-h-[44px] bg-white rounded-lg shadow-sm text-ink-700 font-bold flex items-center justify-center text-lg transition-colors active:bg-rice-200"
                aria-label={t("common.increaseQty")}
              >
                +
              </button>
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex items-center gap-3 p-4 rounded-xl border-2 border-rice-300 bg-rice-50">
              <input
                type="checkbox"
                checked={enabledMeals.breakfast}
                disabled
                aria-label="Breakfast slot (enrolled)"
                className="w-5 h-5 accent-emerald-600 rounded opacity-75 cursor-not-allowed"
              />
              <div className="flex-1">
                <h4 className="font-sans font-bold text-ink-800 text-sm">
                  Breakfast Slot{" "}
                  <span className="text-xs font-normal text-ink-500">
                    ({enabledMeals.breakfast ? "Enrolled" : "Not enrolled"})
                  </span>
                </h4>
                <p className="text-ink-500 text-xs mt-1">Daily rotating menu</p>
              </div>
            </div>

            <div
              className={`space-y-3 transition-opacity ${!enabledMeals.lunch ? "opacity-50 grayscale" : ""}`}
            >
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={enabledMeals.lunch}
                  disabled
                  aria-label="Lunch slot (enrolled)"
                  className="w-5 h-5 accent-emerald-600 rounded opacity-75 cursor-not-allowed"
                />
                <h3 className="text-ink-900 font-bold font-sans text-sm">
                  Lunch Slot
                </h3>
              </div>
              <div className="pl-8 space-y-3">
                {plan?.mealSlots
                  ?.find((s) => s.mealType === "lunch")
                  ?.options?.filter(
                    (o) =>
                      o.isActive !== false && o.isCustomerSelectable !== false,
                  )
                  ?.map((option) => (
                    <label
                      key={option.id}
                      className={`block p-3 rounded-xl border-2 cursor-pointer ${lunchOptionId === option.id && enabledMeals.lunch ? "border-emerald-600 bg-emerald-50/20" : "border-rice-300"}`}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="radio"
                          checked={lunchOptionId === option.id}
                          onChange={() => setLunchOptionId(option.id)}
                          disabled={!enabledMeals.lunch}
                          className="mt-1 accent-emerald-600"
                        />
                        <div>
                          <h4 className="font-sans font-bold text-ink-900 text-sm">
                            {option.label}
                          </h4>
                        </div>
                      </div>
                    </label>
                  ))}
              </div>
            </div>

            <div
              className={`space-y-3 transition-opacity ${!enabledMeals.dinner ? "opacity-50 grayscale" : ""}`}
            >
              <div className="flex items-center gap-3 pt-4 border-t border-rice-300">
                <input
                  type="checkbox"
                  checked={enabledMeals.dinner}
                  disabled
                  aria-label="Dinner slot (enrolled)"
                  className="w-5 h-5 accent-emerald-600 rounded opacity-75 cursor-not-allowed"
                />
                <h3 className="text-ink-900 font-bold font-sans text-sm">
                  Dinner Slot
                </h3>
              </div>
              <div className="pl-8 space-y-3">
                {plan?.mealSlots
                  ?.find((s) => s.mealType === "dinner")
                  ?.options?.filter(
                    (o) =>
                      o.isActive !== false && o.isCustomerSelectable !== false,
                  )
                  ?.map((option) => (
                    <label
                      key={option.id}
                      className={`block p-3 rounded-xl border-2 cursor-pointer ${dinnerOptionId === option.id && enabledMeals.dinner ? "border-emerald-600 bg-emerald-50/20" : "border-rice-300"}`}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="radio"
                          checked={dinnerOptionId === option.id}
                          onChange={() => setDinnerOptionId(option.id)}
                          disabled={!enabledMeals.dinner}
                          className="mt-1 accent-emerald-600"
                        />
                        <div>
                          <h4 className="font-sans font-bold text-ink-900 text-sm">
                            {option.label}
                          </h4>
                        </div>
                      </div>
                    </label>
                  ))}
              </div>
            </div>
            <p className="text-xs text-ink-500 bg-rice-50 border border-rice-200 rounded-lg p-3">
              Meal slot additions or removals affect your daily rate and can be
              updated by contacting support/admin.
            </p>
          </div>

          <div className="bg-rice-50 p-4 rounded-xl border border-rice-200">
            <div className="flex justify-between font-sans text-sm mb-2">
              <span className="text-ink-600">{t("customer.modal.newDailyRate")}</span>
              <span className="font-bold text-ink-900">
                ₹{calculatedDailyPrice * quantity}
              </span>
            </div>
          </div>

          <div className="pt-2 flex gap-3">
            <Button
              type="button"
              variant="secondary"
              className="flex-1 font-sans min-h-[44px]"
              onClick={onClose}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              className="flex-1 font-sans min-h-[44px]"
              isLoading={updateMutation.isPending}
            >
              {t("customer.modal.saveChanges")}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
