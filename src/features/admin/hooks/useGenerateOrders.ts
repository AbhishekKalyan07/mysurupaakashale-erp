import { useState, useRef } from "react";
import { orderService } from "@/shared/services/business/orderService";
import toast from "react-hot-toast";
import { getTodayIST } from "@/features/kitchen/hooks/useKitchenDashboard";

export function useGenerateOrders() {
  const [isGenerating, setIsGenerating] = useState(false);
  const inFlightRef = useRef(false);

  const generateOrders = async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setIsGenerating(true);
    try {
      const today = getTodayIST();
      const result = await orderService.generateDailyOrders(today);
      if (result.success) {
        toast.success(result.message);
      } else {
        toast.error(result.message);
      }
    } catch (err: unknown) {
      console.error("Error generating orders:", err);
      toast.error((err as Error).message || "Failed to generate orders.");
    } finally {
      inFlightRef.current = false;
      setIsGenerating(false);
    }
  };

  return { generateOrders, isGenerating };
}
