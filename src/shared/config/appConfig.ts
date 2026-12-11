import type { MealType } from "@/shared/types";

export const MEAL_TYPES: readonly MealType[] = [
  "breakfast",
  "lunch",
  "dinner",
] as const;

export const MAX_ADDON_QUANTITY = 10;

export const APP_CONFIG = {
  timezone: "Asia/Kolkata",
  currency: {
    code: "INR",
    locale: "en-IN",
    symbol: "₹",
  },
  dateFormat: {
    display: "MMM dd, yyyy", // e.g. Oct 14, 2026
    system: "en-CA", // YYYY-MM-DD
  },
  billing: {
    invoicePrefix: "MP",
  },
  reporting: {
    dailyPrefix: "report_daily_",
    monthlyPrefix: "report_monthly_",
  },
  pagination: {
    defaultPageSize: 50,
    maxPageSize: 100,
  },
  orders: {
    mealTypes: MEAL_TYPES,
    maxAddonQuantity: MAX_ADDON_QUANTITY,
    shiftCutoffHours: {
      breakfastEnd: 11,
      lunchEnd: 16,
    },
    etaStartHours: {
      breakfast: 8,
      lunch: 13,
      dinner: 19,
    },
    etaMinutesPerStop: 15,
  },
} as const;
