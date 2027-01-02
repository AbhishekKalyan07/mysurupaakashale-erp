import { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMealPlans } from "../hooks/useMealPlans";
import { useCustomerAddresses } from "../hooks/useCustomerAddresses";
import { subscriptionService } from "@/shared/services/business/subscriptionService";
import { pricingService } from "@/shared/services/business/pricingService";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { useMySubscription } from "../hooks/useMySubscription";
import { notifySubscriptionCreated } from "@/shared/services/firestore/notificationService";
import { LoadingScreen } from "@/shared/components/feedback/LoadingScreen";
import { ErrorState } from "@/shared/components/feedback/ErrorState";
import { PremiumButton as Button } from "@/shared/components/ui/PremiumButton";
import { PremiumCard as Card } from "@/shared/components/ui/PremiumCard";
import { PremiumInput as Input } from "@/shared/components/ui/PremiumInput";
import { QuantityStepper } from "@/shared/components/ui/QuantityStepper";
import { toast } from "react-hot-toast";
import { extractErrorMessage } from "@/shared/utils/errorHandler";
import {
  ArrowRight,
  ArrowLeft,
  MapPin,
  Utensils,
  Calendar,
  CheckCircle,
  Plus,
  AlertCircle,
  XCircle,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/shared/lib/queryKeys";
import { useBusinessSettings } from "@/features/admin/hooks/useSettings";
import { ManualPaymentPanel } from "../components/ManualPaymentPanel";
import { getTodayIST } from "@/shared/utils/dateUtils";
import { isMysuruCityPincode } from "@/shared/services/business/operationalRouter";

// Zod Schema for Address
const addressFormSchema = z.object({
  label: z.string().min(1, "Label is required (e.g., Home, Office)").max(50),
  line1: z
    .string()
    .min(5, "Address line 1 must be at least 5 characters")
    .max(200),
  line2: z.string().max(200).optional(),
  city: z.string().min(1, "City is required").max(100),
  state: z.string().min(1, "State is required").max(100),
  pincode: z
    .string()
    .trim()
    .regex(/^[1-9][0-9]{5}$/, "Pincode must be exactly 6 digits")
    .optional()
    .or(z.literal("")),
});

type AddressFormValues = z.infer<typeof addressFormSchema>;

export function SubscriptionWizardPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { firebaseUser } = useAuth();

  const {
    data: plans,
    isLoading: isPlansLoading,
    error: plansError,
    refetch,
  } = useMealPlans();
  const { addresses, addAddress, isAdding } = useCustomerAddresses();
  const { data: settings, isLoading: isSettingsLoading } =
    useBusinessSettings();
  const { data: activeSub, isLoading: isSubLoading } = useMySubscription();

  // Selected Plan ID
  const initialPlanId = location.state?.planId || plans?.[0]?.id || "";
  const [selectedPlanId, setSelectedPlanId] = useState<string>(initialPlanId);
  const plan = plans?.find((p) => p.id === (selectedPlanId || initialPlanId));

  // Step state
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [createdSubscriptionId, setCreatedSubscriptionId] = useState<
    string | null
  >(null);

  // Form states
  const [lunchOptionId, setLunchOptionId] = useState<string>("");
  const [dinnerOptionId, setDinnerOptionId] = useState<string>("");
  const [enabledMeals, setEnabledMeals] = useState<Record<string, boolean>>({
    breakfast: true,
    lunch: true,
    dinner: true,
  });
  const [selectedAddressId, setSelectedAddressId] = useState<string>("");
  const [quantity, setQuantity] = useState<number>(1);
  const [billingCycle, setBillingCycle] = useState<"weekly" | "monthly">(
    "monthly",
  );
  const [autoRenew, setAutoRenew] = useState<boolean>(true);

  // Skip Sunday for default start date in IST
  const getDefaultStartDate = () => {
    const todayIST = getTodayIST();
    const [y, m, d] = todayIST.split("-").map(Number);
    const dateObj = new Date(Date.UTC(y, m - 1, d + 1));
    if (dateObj.getUTCDay() === 0) {
      dateObj.setUTCDate(dateObj.getUTCDate() + 1); // Skip Sunday
    }
    return dateObj.toISOString().split("T")[0];
  };

  const [startDate, setStartDate] = useState<string>(getDefaultStartDate());

  // Calculate End Date (Month-End for monthly cycle, 7 days for weekly)
  const calculateEndDate = (start: string, cycle: "weekly" | "monthly") => {
    if (!start || typeof start !== "string" || !start.includes("-")) {
      return getDefaultStartDate();
    }
    const parts = start.split("-");
    if (parts.length !== 3) return getDefaultStartDate();
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const day = parseInt(parts[2], 10);
    if (isNaN(year) || isNaN(month) || isNaN(day)) return getDefaultStartDate();

    if (cycle === "monthly") {
      const lastDayDate = new Date(Date.UTC(year, month, 0));
      const lastDay = String(lastDayDate.getUTCDate()).padStart(2, "0");
      return `${parts[0]}-${parts[1]}-${lastDay}`;
    }

    const cur = new Date(Date.UTC(year, month - 1, day));
    let remainingDaysToAdd = 6; // start date is delivery day 1

    while (remainingDaysToAdd > 0) {
      cur.setUTCDate(cur.getUTCDate() + 1);
      if (cur.getUTCDay() !== 0) {
        remainingDaysToAdd--;
      }
    }
    return cur.toISOString().split("T")[0];
  };

  const getDeliveryDaysCount = (start: string, end: string) => {
    if (!start || !end || !start.includes("-") || !end.includes("-")) return 0;
    const [sy, sm, sd] = start.split("-").map(Number);
    const [ey, em, ed] = end.split("-").map(Number);
    if (
      isNaN(sy) ||
      isNaN(sm) ||
      isNaN(sd) ||
      isNaN(ey) ||
      isNaN(em) ||
      isNaN(ed)
    ) {
      return 0;
    }
    const cur = new Date(Date.UTC(sy, sm - 1, sd));
    const endObj = new Date(Date.UTC(ey, em - 1, ed));
    let count = 0;
    while (cur <= endObj) {
      if (cur.getUTCDay() !== 0) count++;
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return count;
  };

  const endDate = calculateEndDate(startDate, billingCycle);

  const toggleMeal = (type: string) => {
    setEnabledMeals((prev) => {
      const next = { ...prev, [type]: !prev[type] };
      // Enforce at least 1 meal
      if (!next.breakfast && !next.lunch && !next.dinner) {
        return prev;
      }
      return next;
    });
  };

  const selectedMealsCount = Object.values(enabledMeals).filter(Boolean).length;

  let calculatedDailyPrice = 0;
  if (plan) {
    if (plan.pricingMatrix) {
      const activeMeals = [];
      if (enabledMeals.breakfast) activeMeals.push("breakfast");
      if (enabledMeals.lunch) activeMeals.push("lunch");
      if (enabledMeals.dinner) activeMeals.push("dinner");
      const key = activeMeals.join("_") as keyof typeof plan.pricingMatrix;
      calculatedDailyPrice = plan.pricingMatrix[key] || plan.pricePerDay;
    } else {
      const pricePerMeal = Math.round(plan.pricePerDay / 3);
      calculatedDailyPrice = pricePerMeal * selectedMealsCount;
    }
  }

  // Address creation UI state
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [submittingDraft, setSubmittingDraft] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<AddressFormValues>({
    resolver: zodResolver(addressFormSchema),
    defaultValues: {
      label: "Home",
      city: "Mysuru",
      state: "Karnataka",
    },
  });
  const watchedPincode = watch("pincode");

  const activeLunchOptions = (
    plan?.mealSlots?.find((s) => s.mealType === "lunch")?.options || []
  ).filter((o) => o.isActive !== false && o.isCustomerSelectable !== false);
  const activeDinnerOptions = (
    plan?.mealSlots?.find((s) => s.mealType === "dinner")?.options || []
  ).filter((o) => o.isActive !== false && o.isCustomerSelectable !== false);

  const isLunchSelectionValid =
    !enabledMeals.lunch || activeLunchOptions.some((o) => o.id === lunchOptionId);
  const isDinnerSelectionValid =
    !enabledMeals.dinner || activeDinnerOptions.some((o) => o.id === dinnerOptionId);
  const areMealSelectionsValid = isLunchSelectionValid && isDinnerSelectionValid;

  const handleProceedToAddress = () => {
    if (!isLunchSelectionValid) {
      toast.error(
        "Please select a valid lunch option or uncheck Lunch before continuing.",
      );
      return;
    }
    if (!isDinnerSelectionValid) {
      toast.error(
        "Please select a valid dinner option or uncheck Dinner before continuing.",
      );
      return;
    }
    setStep(2);
  };

  // Initialize selected options once plan is loaded (via effect, never during render)
  useEffect(() => {
    if (plan && !lunchOptionId && !dinnerOptionId) {
      const lunchSlot = plan.mealSlots?.find((s) => s.mealType === "lunch");
      const dinnerSlot = plan.mealSlots?.find((s) => s.mealType === "dinner");
      const selectableLunchOptions = (lunchSlot?.options || []).filter(
        (o) => o.isActive !== false && o.isCustomerSelectable !== false,
      );
      const selectableDinnerOptions = (dinnerSlot?.options || []).filter(
        (o) => o.isActive !== false && o.isCustomerSelectable !== false,
      );
      setLunchOptionId(selectableLunchOptions[0]?.id || "");
      setDinnerOptionId(selectableDinnerOptions[0]?.id || "");
    }
  }, [plan, lunchOptionId, dinnerOptionId]);

  if (isPlansLoading || isSettingsLoading || isSubLoading) {
    return <LoadingScreen />;
  }

  if (
    activeSub &&
    activeSub.status !== "cancelled" &&
    activeSub.status !== "expired" &&
    !createdSubscriptionId &&
    !submittingDraft
  ) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12">
        <ErrorState
          title="Active Subscription Exists"
          description="You already have an active or pending meal plan. You must cancel your current plan before switching to a new one."
          onRetry={() => navigate("/dashboard")}
        />
      </div>
    );
  }

  if (plansError || !plans || plans.length === 0) {
    return (
      <ErrorState
        title="Could not load plan details"
        description="We couldn't retrieve the plans. Please head back and choose a plan."
        onRetry={refetch}
      />
    );
  }

  const handleSelectPlan = (id: string) => {
    setSelectedPlanId(id);
    const newPlan = plans?.find((p) => p.id === id);
    if (newPlan) {
      // Default to first active & customer-selectable option of the new plan
      const lunchSlot = newPlan.mealSlots?.find((s) => s.mealType === "lunch");
      const dinnerSlot = newPlan.mealSlots?.find(
        (s) => s.mealType === "dinner",
      );
      const activeLunchOptions = (lunchSlot?.options || []).filter(
        (o) => o.isActive !== false && o.isCustomerSelectable !== false,
      );
      const activeDinnerOptions = (dinnerSlot?.options || []).filter(
        (o) => o.isActive !== false && o.isCustomerSelectable !== false,
      );
      setLunchOptionId(activeLunchOptions[0]?.id || "");
      setDinnerOptionId(activeDinnerOptions[0]?.id || "");
    }
  };

  // PART 3: Do not automatically select or confirm customer address/pincode on their behalf.
  // The customer must explicitly select a saved address or add and confirm a new one.

  // Handle address form submit
  const onAddressSubmit = async (data: AddressFormValues) => {
    try {
      if (data.pincode && data.pincode.trim().length > 0) {
        const { deliveryZoneRepository } = await import(
          "@/shared/services/firestore/deliveryZoneRepository"
        );
        const { resolveOperationalZoneAndKitchen } = await import(
          "@/shared/services/business/operationalRouter"
        );
        const allZones = await deliveryZoneRepository.list();
        try {
          resolveOperationalZoneAndKitchen({ pincode: data.pincode.trim() }, allZones);
        } catch (routingErr: unknown) {
          toast.error(
            extractErrorMessage(
              routingErr,
              `No zone available for your location (pincode ${data.pincode}). Please select an address in our delivery zones.`,
            ),
          );
          return;
        }
      }

      const newAddr = await addAddress({
        ...data,
        isDefault: addresses.length === 0, // default if first address
        lat: null,
        lng: null,
      });
      setSelectedAddressId(newAddr.id);
      setShowAddressForm(false);
      reset();
    } catch (err) {
      console.error("Failed to save address:", err);
      toast.error("Failed to save address. Please try again.");
    }
  };

  // Validate and proceed to Step 3
  const handleProceedToReview = async () => {
    if (!selectedAddressId) return;
    const currentAddress = addresses.find((a) => a.id === selectedAddressId);
    if (!currentAddress) return;

    try {
      if (currentAddress.pincode && currentAddress.pincode.trim().length > 0) {
        const { deliveryZoneRepository } = await import(
          "@/shared/services/firestore/deliveryZoneRepository"
        );
        const { resolveOperationalZoneAndKitchen } = await import(
          "@/shared/services/business/operationalRouter"
        );
        const allZones = await deliveryZoneRepository.list();
        resolveOperationalZoneAndKitchen(currentAddress, allZones);
      }
      setStep(3);
    } catch (err: unknown) {
      toast.error(
        extractErrorMessage(
          err,
          `No zone available for your location (pincode ${currentAddress.pincode}). Please select or add an address in our delivery zones.`,
        ),
      );
    }
  };

  // Submit Draft
  const handleConfirmSubscription = async () => {
    if (!plan || !selectedAddressId) return;
    if (!isLunchSelectionValid || !isDinnerSelectionValid) {
      setSubmissionError(
        "Selected lunch or dinner slot does not have a valid active option. Please update your meal selection.",
      );
      return;
    }

    setSubmittingDraft(true);
    setSubmissionError(null);

    const mealPreferences = [];
    if (enabledMeals.breakfast) {
      mealPreferences.push({
        mealType: "breakfast" as const,
        selectedOptionId: null,
      });
    }
    if (enabledMeals.lunch) {
      mealPreferences.push({
        mealType: "lunch" as const,
        selectedOptionId: lunchOptionId || null,
      });
    }
    if (enabledMeals.dinner) {
      mealPreferences.push({
        mealType: "dinner" as const,
        selectedOptionId: dinnerOptionId || null,
      });
    }

    try {
      // Validate delivery zone serviceability for selected address
      const currentAddress = addresses.find((a) => a.id === selectedAddressId);
      if (currentAddress && currentAddress.pincode && currentAddress.pincode.trim().length > 0) {
        const { deliveryZoneRepository } = await import(
          "@/shared/services/firestore/deliveryZoneRepository"
        );
        const { resolveOperationalZoneAndKitchen } = await import(
          "@/shared/services/business/operationalRouter"
        );
        const allZones = await deliveryZoneRepository.list();
        try {
          resolveOperationalZoneAndKitchen(currentAddress, allZones);
        } catch (routingErr: unknown) {
          setSubmissionError(
            extractErrorMessage(
              routingErr,
              `No zone available for your location (pincode ${currentAddress.pincode}). Please select a serviceable address.`,
            ),
          );
          setSubmittingDraft(false);
          return;
        }
      }

      // Phase 3: Create subscription via Business Service
      const subscriptionId = await subscriptionService.createSubscription(
        firebaseUser!.uid,
        plan.id,
        plan.tier,
        quantity,
        calculatedDailyPrice,
        plan.pricingMatrix ||
          (await pricingService.getEffectivePricing(startDate, plan.tier)),
        mealPreferences,
        startDate,
        selectedAddressId,
        billingCycle,
        endDate,
        autoRenew,
      );

      // Notify the customer their subscription draft is created.
      // Fire-and-forget — a failed notification must not block the redirect.
      notifySubscriptionCreated(
        firebaseUser!.uid,
        subscriptionId,
        plan.tier,
      ).catch((err) =>
        console.error("[SubscriptionWizard] notification failed:", err),
      );

      // Save ID to state for Step 4
      setCreatedSubscriptionId(subscriptionId);

      // Invalidate queries so subscription pages refresh
      queryClient.invalidateQueries({
        queryKey: queryKeys.subscriptions.all,
      });

      // Proceed to Step 4 (Payment) instead of redirecting
      setStep(4);
    } catch (err: unknown) {
      console.error("Error creating subscription draft:", err);
      setSubmissionError(
        extractErrorMessage(
          err,
          "An unexpected error occurred. Please verify your address or pincode.",
        ),
      );
    } finally {
      setSubmittingDraft(false);
    }
  };

  const handleCancelDraft = async () => {
    if (!createdSubscriptionId) return;
    if (!confirm("Are you sure you want to cancel this draft subscription?"))
      return;
    try {
      await subscriptionService.rejectSubscription(
        activeSub! ||
          ({ id: createdSubscriptionId, status: "pending_payment" } as any),
      );
      queryClient.invalidateQueries({ queryKey: queryKeys.subscriptions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.payments.all });
      navigate("/customer/plans");
    } catch (err) {
      console.error(err);
      toast.error("Failed to cancel draft.");
    }
  };

  const currentAddress = addresses?.find((a) => a.id === selectedAddressId);

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      {/* Stepper Header */}
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 mb-6 sm:mb-8 border-b border-rice-300 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-display text-amber-950 font-bold">
            Subscribe to {plan?.name}
          </h1>
          <p className="text-ink-500 text-xs font-sans mt-0.5">
            Step {step} of 4
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div
            className={`w-8 h-8 rounded-full flex items-center justify-center font-sans font-semibold text-xs transition-colors ${step >= 1 ? "bg-emerald-600 text-stone-50" : "bg-rice-200 text-ink-600"}`}
          >
            1
          </div>
          <div className="w-8 h-0.5 bg-rice-200"></div>
          <div
            className={`w-8 h-8 rounded-full flex items-center justify-center font-sans font-semibold text-xs transition-colors ${step >= 2 ? "bg-emerald-600 text-stone-50" : "bg-rice-200 text-ink-600"}`}
          >
            2
          </div>
          <div className="w-8 h-0.5 bg-rice-200"></div>
          <div
            className={`w-8 h-8 rounded-full flex items-center justify-center font-sans font-semibold text-xs transition-colors ${step >= 3 ? "bg-emerald-600 text-stone-50" : "bg-rice-200 text-ink-600"}`}
          >
            3
          </div>
          <div className="w-8 h-0.5 bg-rice-200"></div>
          <div
            className={`w-8 h-8 rounded-full flex items-center justify-center font-sans font-semibold text-xs transition-colors ${step >= 4 ? "bg-emerald-600 text-stone-50" : "bg-rice-200 text-ink-600"}`}
          >
            4
          </div>
        </div>
      </div>

      {submissionError && (
        <Card className="border-2 border-red-500 bg-red-50 p-4 mb-6 flex gap-3 items-start">
          <AlertCircle className="text-red-600 shrink-0 mt-0.5" size={20} />
          <div>
            <h4 className="text-red-950 font-bold font-sans text-sm">
              Subscription setup failed
            </h4>
            <p className="text-red-800 font-sans text-xs mt-1">
              {submissionError}
            </p>
          </div>
        </Card>
      )}

      {/* STEP 1: Meal Slots preferences */}
      {step === 1 && (
        <div className="space-y-6">
          <div className="bg-rice-50 p-4 rounded-xl border border-rice-300/80 mb-6">
            <h3 className="text-sm font-sans font-bold text-ink-800 mb-2">
              Switch Plan Tier:
            </h3>
            <div className="flex flex-wrap gap-2">
              {plans.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPlan(p.id)}
                  className={`px-4 py-2 text-xs font-sans font-semibold rounded-lg border transition-all ${
                    p.id === plan?.id
                      ? "bg-emerald-600 text-stone-50 border-emerald-600"
                      : "bg-rice-100 text-ink-600 border-rice-300 hover:bg-rice-200"
                  }`}
                >
                  {p.name} (₹{p.pricePerDay}/day)
                </button>
              ))}
            </div>
          </div>

          <h2 className="text-lg font-display font-bold text-ink-900 flex items-center gap-2">
            <Utensils className="text-emerald-600" size={20} /> Choose your
            daily meal preferences
          </h2>
          <p className="text-ink-500 text-xs font-sans -mt-3 mb-6">
            Choose what you'd like to receive for lunch and dinner. You can swap
            this weekly. Breakfast is fixed to the daily rotating menu.
          </p>

          <div className="space-y-6">
            {/* Breakfast */}
            <div className="space-y-3">
              <label className="flex items-center gap-3 p-4 rounded-xl border-2 border-rice-300 bg-rice-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enabledMeals.breakfast}
                  onChange={() => toggleMeal("breakfast")}
                  className="w-5 h-5 accent-emerald-600 rounded"
                />
                <div className="flex-1">
                  <h4 className="font-sans font-bold text-ink-800 text-sm">
                    Breakfast Slot
                  </h4>
                  <p className="text-ink-500 text-xs mt-1">
                    Daily rotating menu (Idli, Shavige Bath, Khara Bath, etc.)
                  </p>
                </div>
              </label>
            </div>

            {/* Lunch Selection */}
            <div
              className={`space-y-3 transition-opacity ${!enabledMeals.lunch ? "opacity-50 grayscale" : ""}`}
            >
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={enabledMeals.lunch}
                  onChange={() => toggleMeal("lunch")}
                  className="w-5 h-5 accent-emerald-600 rounded"
                />
                <h3 className="text-ink-900 font-bold font-sans text-sm">
                  Lunch Slot
                </h3>
              </label>
              <div className="pl-8 space-y-3">
                {activeLunchOptions.length === 0 && enabledMeals.lunch && (
                  <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3 font-sans">
                    No active customer-selectable lunch options are available for this plan. Uncheck Lunch or switch plans to continue.
                  </p>
                )}
                {activeLunchOptions.map((option) => (
                    <label
                      key={option.id}
                      className={`block p-4 rounded-xl border-2 cursor-pointer transition-all ${
                        lunchOptionId === option.id && enabledMeals.lunch
                          ? "border-emerald-600 bg-emerald-50/20"
                          : "border-rice-300 hover:border-ink-400"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="radio"
                          name="lunch"
                          checked={lunchOptionId === option.id}
                          onChange={() => setLunchOptionId(option.id)}
                          disabled={!enabledMeals.lunch}
                          className="mt-1 accent-emerald-600"
                        />
                        <div>
                          <h4 className="font-sans font-bold text-ink-900 text-sm">
                            {option.label}
                          </h4>
                          <p className="text-ink-500 text-xs mt-1">
                            Includes: {option.items?.join(", ") || "Standard items"}
                          </p>
                        </div>
                      </div>
                    </label>
                  ))}
              </div>
            </div>

            {/* Dinner Selection */}
            <div
              className={`space-y-3 transition-opacity ${!enabledMeals.dinner ? "opacity-50 grayscale" : ""}`}
            >
              <label className="flex items-center gap-3 pt-6 border-t border-rice-300">
                <input
                  type="checkbox"
                  checked={enabledMeals.dinner}
                  onChange={() => toggleMeal("dinner")}
                  className="w-5 h-5 accent-emerald-600 rounded"
                />
                <h3 className="text-ink-900 font-bold font-sans text-sm">
                  Dinner Slot
                </h3>
              </label>
              <div className="pl-8 space-y-3">
                {activeDinnerOptions.length === 0 && enabledMeals.dinner && (
                  <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3 font-sans">
                    No active customer-selectable dinner options are available for this plan. Uncheck Dinner or switch plans to continue.
                  </p>
                )}
                {activeDinnerOptions.map((option) => (
                    <label
                      key={option.id}
                      className={`block p-4 rounded-xl border-2 cursor-pointer transition-all ${
                        dinnerOptionId === option.id && enabledMeals.dinner
                          ? "border-emerald-600 bg-emerald-50/20"
                          : "border-rice-300 hover:border-ink-400"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="radio"
                          name="dinner"
                          checked={dinnerOptionId === option.id}
                          onChange={() => setDinnerOptionId(option.id)}
                          disabled={!enabledMeals.dinner}
                          className="mt-1 accent-emerald-600"
                        />
                        <div>
                          <h4 className="font-sans font-bold text-ink-900 text-sm">
                            {option.label}
                          </h4>
                          <p className="text-ink-500 text-xs mt-1">
                            Includes: {option.items?.join(", ") || "Standard items"}
                          </p>
                        </div>
                      </div>
                    </label>
                  ))}
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-6 border-t border-rice-300">
            <Button
              onClick={handleProceedToAddress}
              disabled={!areMealSelectionsValid}
              className="flex items-center gap-2 font-sans font-semibold"
            >
              Continue to Address <ArrowRight size={16} />
            </Button>
          </div>
        </div>
      )}

      {/* STEP 2: Address Selection */}
      {step === 2 && (
        <div className="space-y-6">
          <h2 className="text-lg font-display font-bold text-ink-900 flex items-center gap-2">
            <MapPin className="text-emerald-600" size={20} /> Choose Delivery
            Address
          </h2>
          <p className="text-ink-500 text-xs font-sans -mt-3 mb-6">
            We deliver three times daily. Choose where you want your meals
            dropped off. Pincode must be in our coverage zone.
          </p>

          {!showAddressForm ? (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                {addresses.map((addr) => {
                  const hasPincode = Boolean(addr.pincode && addr.pincode.trim().length > 0);
                  const isPincodeServiceable = hasPincode ? isMysuruCityPincode(addr.pincode!.trim()) : false;
                  const isSelected = selectedAddressId === addr.id;
                  return (
                    <Card
                      key={addr.id}
                      onClick={() => {
                        if (hasPincode && !isPincodeServiceable) {
                          toast.error(
                            `Pincode ${addr.pincode} is not serviceable. We currently only deliver to Mysuru City (570001–570032).`
                          );
                          return;
                        }
                        setSelectedAddressId(addr.id);
                      }}
                      className={`p-4 cursor-pointer border-2 transition-all flex flex-col justify-between ${
                        isSelected
                          ? "border-emerald-600 bg-emerald-50/10 shadow-sm ring-1 ring-emerald-600/30"
                          : hasPincode && !isPincodeServiceable
                          ? "border-red-200 bg-red-50/20 opacity-75 hover:border-red-400"
                          : "border-rice-300 hover:border-emerald-500/70"
                      }`}
                    >
                      <div>
                        <div className="flex justify-between items-center mb-2">
                          <span className="font-sans font-bold text-ink-800 text-sm">
                            {addr.label}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {!hasPincode ? (
                              <span className="text-[10px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded font-sans font-bold flex items-center gap-1">
                                Serviceability cannot be determined yet
                              </span>
                            ) : isPincodeServiceable ? (
                              <span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded font-sans font-bold flex items-center gap-1">
                                ✓ Serviceable
                              </span>
                            ) : (
                              <span className="text-[10px] bg-red-100 text-red-700 px-2 py-0.5 rounded font-sans font-bold flex items-center gap-1">
                                ✕ Outside Mysuru
                              </span>
                            )}
                            {addr.isDefault && (
                              <span className="text-[10px] bg-rice-100 text-ink-500 px-1.5 py-0.5 rounded font-sans uppercase font-bold">
                                Default
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="text-ink-600 text-xs font-sans line-clamp-2">
                          {addr.line1}
                        </p>
                        {addr.line2 && (
                          <p className="text-ink-600 text-xs font-sans line-clamp-1">
                            {addr.line2}
                          </p>
                        )}
                        <p className="text-ink-700 text-xs font-semibold font-sans mt-2">
                          {addr.city}{addr.pincode ? `, ${addr.pincode}` : ""}
                        </p>
                      </div>
                      {isSelected && (
                        <div className="mt-3 pt-2 border-t border-emerald-100 flex items-center justify-between text-emerald-700 text-xs font-bold">
                          <span className="flex items-center gap-1">
                            <CheckCircle size={14} /> Confirmed Delivery Address
                          </span>
                        </div>
                      )}
                    </Card>
                  );
                })}

                {/* Add new address button */}
                <Card
                  onClick={() => setShowAddressForm(true)}
                  className="p-4 cursor-pointer border-dashed border-2 border-ink-400 hover:border-emerald-600 bg-rice-50/50 flex flex-col items-center justify-center text-ink-500 hover:text-emerald-600 gap-2 h-full min-h-[120px]"
                >
                  <Plus size={24} />
                  <span className="font-sans font-semibold text-xs uppercase tracking-wider">
                    Add New Address
                  </span>
                </Card>
              </div>

              {addresses.length === 0 && (
                <p className="text-amber-700 bg-amber-50 border border-amber-200 p-3 rounded-lg text-xs font-sans">
                  You have no saved addresses yet. Please add a delivery address
                  to proceed.
                </p>
              )}
            </div>
          ) : (
            /* Add Address Form */
            <form
              onSubmit={handleSubmit(onAddressSubmit)}
              className="space-y-4 bg-rice-50 p-6 rounded-xl border border-rice-300"
            >
              <h3 className="font-display font-bold text-ink-900 text-base mb-2">
                Add New Address
              </h3>

              <div className="grid sm:grid-cols-2 gap-4">
                <Input
                  label="Address Label (e.g. Home, Office)"
                  placeholder="Home"
                  {...register("label")}
                  error={errors.label?.message}
                />
                <div>
                  <Input
                    label="Pincode (Optional)"
                    placeholder="570001 (Optional)"
                    {...register("pincode")}
                    error={errors.pincode?.message}
                  />
                  {watchedPincode && watchedPincode.trim().length === 6 && (
                    <div className="mt-1 text-xs">
                      {isMysuruCityPincode(watchedPincode) ? (
                        <p className="text-emerald-700 font-semibold flex items-center gap-1">
                          <CheckCircle size={12} /> Serviceable: Mysuru City Delivery Zone
                        </p>
                      ) : (
                        <p className="text-red-600 font-semibold flex items-center gap-1">
                          <AlertCircle size={12} /> Unserviceable: Pincode {watchedPincode} is not served. Only Mysuru City (570001–570032) is supported.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <Input
                label="Street Address / House No / Apartment"
                placeholder="No. 12, 3rd Cross, Gokulam"
                {...register("line1")}
                error={errors.line1?.message}
              />

              <Input
                label="Landmark / Area (Optional)"
                placeholder="Near Ganapathi Temple"
                {...register("line2")}
                error={errors.line2?.message}
              />

              <div className="grid sm:grid-cols-2 gap-4">
                <Input
                  label="City"
                  {...register("city")}
                  error={errors.city?.message}
                  disabled
                />
                <Input
                  label="State"
                  {...register("state")}
                  error={errors.state?.message}
                  disabled
                />
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-rice-300">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setShowAddressForm(false);
                    reset();
                  }}
                  className="font-sans font-semibold"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    isAdding ||
                    (Boolean(watchedPincode && watchedPincode.trim().length === 6 && !isMysuruCityPincode(watchedPincode)))
                  }
                  className="font-sans font-semibold"
                >
                  {isAdding ? "Saving..." : "Confirm & Save Address"}
                </Button>
              </div>
            </form>
          )}

          <div className="flex justify-between pt-6 border-t border-rice-300">
            <Button
              variant="secondary"
              onClick={() => setStep(1)}
              className="flex items-center gap-2 font-sans font-semibold"
            >
              <ArrowLeft size={16} /> Back to Preferences
            </Button>
            <Button
              onClick={handleProceedToReview}
              disabled={!selectedAddressId || showAddressForm}
              className="flex items-center gap-2 font-sans font-semibold"
            >
              Confirm Address & Review Order <ArrowRight size={16} />
            </Button>
          </div>
        </div>
      )}

      {/* STEP 3: Review and Confirm */}
      {step === 3 && plan && (
        <div className="space-y-6">
          <h2 className="text-lg font-display font-bold text-ink-900 flex items-center gap-2">
            <CheckCircle className="text-emerald-600" size={20} /> Review your
            Subscription Details
          </h2>
          <p className="text-ink-500 text-xs font-sans -mt-3 mb-6">
            Verify your choices. You are creating a recurring monthly
            subscription draft. Price is locked in.
          </p>

          <div className="grid md:grid-cols-3 gap-6">
            {/* Left 2 Columns: Summary */}
            <div className="md:col-span-2 space-y-4">
              {/* Preferences Summary */}
              <Card className="p-4 border-rice-300">
                <div className="flex justify-between items-center mb-3">
                  <h3 className="font-sans font-bold text-ink-800 text-sm">
                    Selected Preferences
                  </h3>
                  <QuantityStepper
                    value={quantity}
                    onChange={setQuantity}
                    min={1}
                    max={10}
                    unitLabel="Person"
                    size="sm"
                  />
                </div>
                <div className="space-y-2 text-ink-600 text-xs font-sans">
                  <div className="flex justify-between">
                    <span>Plan Tier:</span>
                    <span className="font-semibold text-ink-900 capitalize">
                      {plan.tier}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Breakfast:</span>
                    <span className="font-semibold text-ink-900">
                      {enabledMeals.breakfast
                        ? "Fixed rotating menu"
                        : "Skipped"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Lunch:</span>
                    <span className="font-semibold text-ink-900">
                      {enabledMeals.lunch
                        ? plan?.mealSlots
                            ?.find((s) => s.mealType === "lunch")
                            ?.options.find((o) => o.id === lunchOptionId)
                            ?.label || "Not Chosen"
                        : "Skipped"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Dinner:</span>
                    <span className="font-semibold text-ink-900">
                      {enabledMeals.dinner
                        ? plan?.mealSlots
                            ?.find((s) => s.mealType === "dinner")
                            ?.options.find((o) => o.id === dinnerOptionId)
                            ?.label || "Not Chosen"
                        : "Skipped"}
                    </span>
                  </div>
                </div>
              </Card>

              {/* Delivery Address Summary */}
              <Card className="p-4 border-rice-300">
                <h3 className="font-sans font-bold text-ink-800 text-sm mb-3">
                  Delivery Address
                </h3>
                {currentAddress ? (
                  <div className="text-xs text-ink-600 font-sans">
                    <span className="font-bold text-ink-900 px-1.5 py-0.5 bg-rice-100 rounded text-[10px] uppercase">
                      {currentAddress.label}
                    </span>
                    <p className="mt-2 text-ink-800 font-medium">
                      {currentAddress.line1}
                    </p>
                    {currentAddress.line2 && (
                      <p className="text-ink-700">{currentAddress.line2}</p>
                    )}
                    <p className="text-ink-700">
                      {currentAddress.city}, {currentAddress.state}
                      {currentAddress.pincode ? ` - ${currentAddress.pincode}` : ""}
                    </p>
                  </div>
                ) : (
                  <span className="text-xs text-rose-600 font-semibold font-sans">
                    No Address Selected!
                  </span>
                )}
              </Card>

              {/* Start Date & Billing Cycle */}
              <Card className="p-4 border-rice-300">
                <h3 className="font-sans font-bold text-ink-800 text-sm mb-3">
                  Billing Cycle
                </h3>
                <div className="flex gap-4 mb-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="billingCycle"
                      checked={billingCycle === "weekly"}
                      onChange={() => setBillingCycle("weekly")}
                      className="accent-emerald-600"
                    />
                    <span className="text-sm font-sans">Weekly (7 days)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="billingCycle"
                      checked={billingCycle === "monthly"}
                      onChange={() => setBillingCycle("monthly")}
                      className="accent-emerald-600"
                    />
                    <span className="text-sm font-sans">Monthly (Month-End)</span>
                  </label>
                </div>

                <h3 className="font-sans font-bold text-ink-800 text-sm mb-3 border-t border-rice-200 pt-3">
                  Select Start Date
                </h3>
                <div className="flex items-center gap-3">
                  <Calendar className="text-ink-500" size={18} />
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => {
                      if (!e.target.value) return;
                      const [y, m, d] = e.target.value.split("-").map(Number);
                      const selected = new Date(Date.UTC(y, m - 1, d));
                      if (selected.getUTCDay() === 0) {
                        alert(
                          "Sundays are holidays. Please select a different start date.",
                        );
                        setStartDate(getDefaultStartDate());
                      } else {
                        setStartDate(e.target.value);
                      }
                    }}
                    min={getDefaultStartDate()}
                    className="border border-ink-400 rounded-md p-1.5 text-xs font-sans"
                  />
                </div>
                <p className="text-[10px] text-ink-500 font-sans mt-2">
                  First delivery will occur on the morning of the selected date.
                  Sundays are holidays and orders will not be delivered.
                </p>
                <div className="mt-3 p-2 bg-rice-100 rounded text-xs text-ink-700 font-sans font-medium">
                  <strong>Plan duration:</strong> {startDate} to {endDate}
                  <div className="text-[10px] font-normal text-ink-500 mt-1">
                    ({getDeliveryDaysCount(startDate, endDate)} deliveries, excluding Sundays)
                  </div>
                </div>
              </Card>
            </div>

            {/* Right Column: Price summary */}
            <div>
              <Card className="p-5 border-rice-300 bg-rice-50/50">
                <h3 className="font-sans font-bold text-ink-900 text-sm mb-3 border-b border-rice-300 pb-2">
                  Pricing Summary
                </h3>
                <div className="space-y-2 text-ink-600 text-xs font-sans mb-4">
                  <div className="flex justify-between">
                    <span>Base daily rate:</span>
                    <span className="font-semibold text-ink-900">
                      ₹{calculatedDailyPrice}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Quantity:</span>
                    <span className="font-semibold text-ink-900">
                      {quantity}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Total daily rate:</span>
                    <span className="font-semibold text-ink-900">
                      ₹{calculatedDailyPrice * quantity}
                    </span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-rice-300/60">
                    <span>Deliveries per day:</span>
                    <span className="font-semibold text-ink-900">
                      {selectedMealsCount} deliveries
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Billing terms:</span>
                    <span className="font-semibold text-ink-900 capitalize">
                      {billingCycle}
                    </span>
                  </div>
                </div>
                <div className="border-t border-rice-300 pt-3 flex justify-between items-center font-bold text-stone-950 text-sm mb-2">
                  <span>Initial Security Deposit:</span>
                  <span className="text-lg">
                    ₹{settings?.pricing.securityDepositAmount || 1000}
                  </span>
                </div>
                <p className="text-[10px] text-ink-500 font-sans mb-6">
                  * {billingCycle === "weekly" ? "Weekly" : "Monthly"} bills
                  will be generated pro-rata at the end of each cycle based on
                  the days you were subscribed. This security deposit is held on
                  your account and refunded upon cancellation.
                </p>

                <div className="border-t border-rice-300 pt-4 mb-4">
                  <div className="flex items-start gap-3">
                    <div className="flex items-center justify-center min-w-[44px] min-h-[44px] -mt-2">
                      <button
                        type="button"
                        onClick={() => setAutoRenew(!autoRenew)}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 ${autoRenew ? "bg-emerald-600" : "bg-rice-300"}`}
                        role="switch"
                        aria-checked={autoRenew}
                        aria-label="Toggle auto-renew"
                      >
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${autoRenew ? "translate-x-5" : "translate-x-0.5"}`}
                        />
                      </button>
                    </div>
                    <div>
                      <h3 className="font-sans font-bold text-ink-800 text-sm">
                        Auto-Renew Subscription
                      </h3>
                      <p className="text-ink-500 text-[10px] font-sans mt-1">
                        {autoRenew
                          ? "Your subscription will automatically renew at the end of the current cycle."
                          : "Your subscription will end naturally after the current cycle is complete."}
                      </p>
                    </div>
                  </div>
                </div>

                <Button
                  onClick={handleConfirmSubscription}
                  disabled={submittingDraft || !selectedAddressId || !areMealSelectionsValid}
                  className="w-full font-sans font-semibold uppercase tracking-wider text-xs min-h-[44px] h-auto py-2.5"
                >
                  {submittingDraft ? "Creating Draft..." : "Confirm & Proceed"}
                </Button>
              </Card>
            </div>
          </div>

          <div className="flex justify-between pt-6 border-t border-rice-300">
            <Button
              variant="secondary"
              onClick={() => setStep(2)}
              className="flex items-center gap-2 font-sans font-semibold"
            >
              <ArrowLeft size={16} /> Back to Address
            </Button>
          </div>
        </div>
      )}

      {/* STEP 4: Payment */}
      {step === 4 && createdSubscriptionId && (
        <div className="space-y-6">
          <h2 className="text-lg font-display font-bold text-ink-900 flex items-center gap-2 mb-4">
            <CheckCircle className="text-emerald-600" size={20} /> Subscription
            Draft Created!
          </h2>
          <p className="text-ink-600 text-sm font-sans mb-6">
            Your subscription has been reserved. To complete your setup and
            begin meal deliveries, please pay the initial security deposit
            below.
          </p>

          <ManualPaymentPanel
            subscriptionId={createdSubscriptionId}
            amount={settings?.pricing.securityDepositAmount || 1000}
            purpose="security_deposit"
            onSuccess={() => {
              navigate("/customer/subscription", {
                state: { justCreated: true },
              });
            }}
          />

          <div className="mt-8 pt-6 border-t border-rice-300">
            <Button
              variant="secondary"
              onClick={handleCancelDraft}
              className="text-rose-600 border-rose-200 hover:bg-rose-50"
            >
              <XCircle size={16} className="mr-2" /> Cancel Draft & Start Over
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
