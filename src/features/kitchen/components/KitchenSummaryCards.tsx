import type { ProductionProgress } from "@/shared/services/business/productionService";
import { PremiumCard as Card } from "@/shared/components/ui/PremiumCard";
import { ChefHat, Loader2, CheckCircle2, Inbox, Percent } from "lucide-react";
import { useTranslation } from "@/shared/i18n/LanguageContext";

interface Props {
  progress: ProductionProgress;
}

export function KitchenSummaryCards({ progress }: Props) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-4 mb-6">
      {/* 1. Today's Orders */}
      <Card className="p-3 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 border-l-4 border-l-turmeric-500">
        <div className="flex items-center gap-1.5 text-ink-500 font-sans text-xs uppercase tracking-wider font-bold truncate">
          <ChefHat size={14} className="text-turmeric-500 shrink-0" />
          <span className="truncate">{t("kitchen.summary.todaysOrders")}</span>
        </div>
        <div className="text-xl sm:text-2xl font-data font-bold text-ink-900">
          {progress.total}
        </div>
      </Card>

      {/* 2. Scheduled */}
      <Card className="p-3 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 border-l-4 border-l-info">
        <div className="flex items-center gap-1.5 text-ink-500 font-sans text-xs uppercase tracking-wider font-bold truncate">
          <Inbox size={14} className="text-info shrink-0" />
          <span className="truncate">{t("status.scheduled")}</span>
        </div>
        <div className="text-xl sm:text-2xl font-data font-bold text-ink-900">
          {progress.scheduled}
        </div>
      </Card>

      {/* 3. Packing */}
      <Card className="p-3 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 border-l-4 border-l-warning">
        <div className="flex items-center gap-1.5 text-ink-500 font-sans text-xs uppercase tracking-wider font-bold truncate">
          <Loader2 size={14} className="text-warning animate-spin shrink-0" />
          <span className="truncate">{t("status.packing")}</span>
        </div>
        <div className="text-xl sm:text-2xl font-data font-bold text-ink-900">
          {progress.packing}
        </div>
      </Card>

      {/* 4. Packed */}
      <Card className="p-3 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 border-l-4 border-l-leaf-500">
        <div className="flex items-center gap-1.5 text-ink-500 font-sans text-xs uppercase tracking-wider font-bold truncate">
          <CheckCircle2 size={14} className="text-leaf-500 shrink-0" />
          <span className="truncate">{t("status.packed")}</span>
        </div>
        <div className="text-xl sm:text-2xl font-data font-bold text-ink-900">
          {progress.packed}
        </div>
      </Card>

      {/* 5. Ready */}
      <Card className="p-3 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 border-l-4 border-l-success">
        <div className="flex items-center gap-1.5 text-ink-500 font-sans text-xs uppercase tracking-wider font-bold truncate">
          <CheckCircle2 size={14} className="text-success shrink-0" />
          <span className="truncate">{t("status.ready")}</span>
        </div>
        <div className="text-xl sm:text-2xl font-data font-bold text-ink-900">
          {progress.ready}
        </div>
      </Card>

      {/* 6. Cancelled */}
      <Card className="p-3 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 border-l-4 border-l-danger bg-danger-subtle/30">
        <div className="flex items-center gap-1.5 text-ink-500 font-sans text-xs uppercase tracking-wider font-bold truncate">
          <Percent size={14} className="text-danger shrink-0" />
          <span className="truncate">{t("status.cancelled")}</span>
        </div>
        <div className="text-xl sm:text-2xl font-data font-bold text-danger">
          {progress.cancelled}
        </div>
      </Card>
    </div>
  );
}
