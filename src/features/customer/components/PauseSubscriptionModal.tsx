import { useState, useRef, useId } from "react";
import { PremiumButton as Button } from "@/shared/components/ui/PremiumButton";
import { PremiumCard as Card } from "@/shared/components/ui/PremiumCard";
import { subscriptionService } from "@/shared/services/business/subscriptionService";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/shared/lib/queryKeys";
import { toast } from "react-hot-toast";
import { extractErrorMessage } from "@/shared/utils/errorHandler";
import type { Subscription } from "@/shared/types";
import { XCircle, Calendar, PauseCircle } from "lucide-react";
import { useScrollLock } from "@/shared/hooks/useScrollLock";
import { useFocusTrap } from "@/shared/hooks/useFocusTrap";

interface PauseSubscriptionModalProps {
  subscription: Subscription;
  onClose: () => void;
}

import { getTodayIST, getModifiableMeals } from "@/shared/utils/dateUtils";
import { useTranslation } from "@/shared/i18n/useTranslation";

export function PauseSubscriptionModal({
  subscription,
  onClose,
}: PauseSubscriptionModalProps) {
  const { t } = useTranslation();
  const [updating, setUpdating] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useScrollLock(true);
  useFocusTrap(modalRef, true, { onEscape: onClose });
  const queryClient = useQueryClient();

  // Calculate India local date and check cancellation cutoffs via canonical getModifiableMeals
  const todayInIndia = getTodayIST();
  const prefs = (subscription.mealPreferences || []).map((p) => p.mealType);
  const canCancelToday = getModifiableMeals(todayInIndia, prefs).length > 0;

  const [todayYear, todayMonth, todayDay] = todayInIndia.split("-").map(Number);
  const minPauseDateObj = new Date(
    Date.UTC(todayYear, todayMonth - 1, todayDay + (canCancelToday ? 0 : 1)),
  );
  const minDateStr = minPauseDateObj.toISOString().split("T")[0];

  const [pauseStartDate, setPauseStartDate] = useState(minDateStr);
  const [pauseEndDate, setPauseEndDate] = useState("");

  const handlePauseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pauseStartDate) {
      toast.error(t("customer.toast.pauseStartRequired"));
      return;
    }
    if (pauseEndDate && pauseEndDate < pauseStartDate) {
      toast.error(t("customer.toast.pauseEndBeforeStart"));
      return;
    }

    setUpdating(true);
    try {
      const shouldPauseNow = pauseStartDate <= todayInIndia;

      await subscriptionService.pauseSubscription(
        subscription,
        shouldPauseNow,
        pauseStartDate,
        pauseEndDate || null,
      );

      queryClient.invalidateQueries({
        queryKey: queryKeys.subscriptions.active(subscription.customerId),
      });

      toast.success(
        shouldPauseNow
          ? t("customer.toast.subPaused")
          : t("customer.toast.subPauseScheduled", { date: pauseStartDate }),
      );
      onClose();
    } catch (err: unknown) {
      console.error("Failed to pause subscription:", err);
      toast.error(extractErrorMessage(err, t("customer.toast.subPauseFailed")));
    } finally {
      setUpdating(false);
    }
  };

  return (
    <div
      ref={modalRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
    >
      <Card className="max-w-md w-full bg-white p-5 sm:p-6 relative rounded-2xl shadow-2xl border border-primary/20 max-h-[90dvh] overflow-y-auto">
        <button
          aria-label={t("common.close")}
          onClick={onClose}
          className="absolute top-2 right-2 sm:top-4 sm:right-4 text-ink-500 hover:text-ink-700 transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center"
        >
          <XCircle size={20} />
        </button>

        <div className="flex items-center gap-3 mb-3">
          <div className="p-2.5 bg-amber-100 text-amber-800 rounded-xl">
            <PauseCircle size={22} />
          </div>
          <div>
            <h2 id={titleId} className="text-xl font-bold font-display text-ink-900">
              {t("customer.pauseSubscription")}
            </h2>
            <p className="text-xs text-ink-600">
              {t("customer.modal.pauseSubDesc")}
            </p>
          </div>
        </div>

        <p className="text-ink-600 text-xs font-sans mb-5 leading-relaxed bg-amber-50/60 p-3 rounded-xl border border-amber-200/60">
          Deliveries will be stopped starting from the start date. If you
          specify an end date, deliveries will automatically resume the
          following day.
        </p>

        <form onSubmit={handlePauseSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-ink-700 mb-1.5 font-sans uppercase tracking-wider flex items-center gap-1.5">
              <Calendar size={14} className="text-emerald-600" /> {t("customer.modal.pauseStartDate")}
            </label>
            <input
              type="date"
              value={pauseStartDate}
              min={minDateStr}
              onChange={(e) => setPauseStartDate(e.target.value)}
              className="w-full border border-ink-300 rounded-xl px-3 py-2.5 text-sm font-sans text-ink-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-data"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-ink-700 mb-1.5 font-sans uppercase tracking-wider flex items-center gap-1.5">
              <Calendar size={14} className="text-emerald-600" /> {t("customer.modal.pauseEndDate")}
            </label>
            <input
              type="date"
              value={pauseEndDate}
              min={pauseStartDate || minDateStr}
              onChange={(e) => setPauseEndDate(e.target.value)}
              className="w-full border border-ink-300 rounded-xl px-3 py-2.5 text-sm font-sans text-ink-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-data"
            />
            <p className="text-[11px] text-ink-500 mt-1 italic">
              Leave empty to pause indefinitely until you choose to resume.
            </p>
          </div>

          <div className="pt-2 flex gap-3">
            <Button
              type="button"
              variant="secondary"
              className="flex-1 font-sans font-bold min-h-[44px]"
              onClick={onClose}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              className="flex-1 font-sans font-bold min-h-[44px]"
              isLoading={updating}
            >
              {t("customer.modal.confirmPause")}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
