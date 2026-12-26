import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockMutateAsync = vi.fn();
const mockNavigate = vi.fn();

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useLocation: () => ({ state: null, pathname: "/customer/subscribe" }),
  };
});

vi.mock("@/features/auth/hooks/useAuth", () => ({
  useAuth: () => ({
    firebaseUser: { uid: "cust-ui-1", displayName: "Customer UI" },
    profile: { id: "cust-ui-1", zoneId: "zone-1", fullName: "Customer UI" },
  }),
}));

vi.mock("@/features/admin/hooks/useSettings", () => ({
  useBusinessSettings: () => ({
    data: {
      pricing: { securityDepositAmount: 1000 },
      companyProfile: { name: "Mysuru Paakashale", upiId: "mp@upi" },
    },
    isLoading: false,
  }),
}));

const mockInvoicesState = {
  data: [
    {
      id: "inv-ui-1",
      invoiceNumber: "INV-UI-001",
      subscriptionId: "sub-ui-1",
      customerId: "cust-ui-1",
      status: "issued",
      totalAmount: 900,
      paidAmount: 0,
      collectedAmount: 0,
      billingPeriodStart: "2026-10-01",
      billingPeriodEnd: "2026-10-31",
      dueDate: "2026-10-31",
      lineItems: [],
    },
  ],
  isLoading: false,
  error: null,
  refetch: vi.fn(),
};

const mockSubscriptionState: { data: any; isLoading: boolean; error: any; refetch: any } = {
  data: null,
  isLoading: false,
  error: null,
  refetch: vi.fn(),
};

const mockMealPlansState: { data: any[]; isLoading: boolean; error: any; refetch: any } = {
  data: [],
  isLoading: false,
  error: null,
  refetch: vi.fn(),
};

vi.mock("../hooks/usePayments", () => ({
  useMyPayments: () => ({
    data: [],
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
  useMyInvoices: () => mockInvoicesState,
  useSubmitPayment: () => ({
    mutateAsync: mockMutateAsync,
    isPending: false,
  }),
}));

vi.mock("../hooks/useMySubscription", () => ({
  useMySubscription: () => mockSubscriptionState,
  useSkipDay: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUnskipDay: () => ({ mutate: vi.fn(), isPending: false }),
  useSubscriptionStats: () => ({ data: { daysOrdered: 0, pausedDates: [], skips: [] } }),
}));

vi.mock("../hooks/useMealPlans", () => ({
  useMealPlans: () => mockMealPlansState,
}));

vi.mock("../hooks/useCustomerAddresses", () => ({
  useCustomerAddresses: () => ({
    addresses: [
      {
        id: "addr-1",
        label: "Home",
        line1: "12 Main Rd",
        city: "Mysuru",
        state: "Karnataka",
        pincode: "570001",
        isDefault: true,
      },
    ],
    addAddress: vi.fn(),
    isAdding: false,
  }),
}));

vi.mock("@/shared/services/business/subscriptionService", () => ({
  subscriptionService: {
    resumeSubscription: vi.fn().mockResolvedValue(undefined),
    rejectSubscription: vi.fn().mockResolvedValue(undefined),
    createSubscription: vi.fn().mockResolvedValue("sub-new"),
  },
}));

vi.mock("@/shared/services/business/orderService", () => ({
  orderService: {
    restoreOrdersForUnskipDay: vi.fn().mockResolvedValue(undefined),
  },
}));

describe("Phase 3 Customer & Auth UI Remediations", () => {
  it("ManualPaymentPanel removes hardcoded bank details and gates Bank Transfer rows on bankAccountNumber", () => {
    const content = readFileSync(
      resolve(
        process.cwd(),
        "src/features/customer/components/ManualPaymentPanel.tsx",
      ),
      "utf-8",
    );
    expect(content).not.toContain("XXXX-XXXX-1234");
    expect(content).not.toContain("SBIN0012345");
    expect(content).not.toContain("State Bank of India");
    expect(content).toContain("hasBankDetails");
    expect(content).toContain("bankAccountNumber");
  });

  it("AddTodayAddonModal and FeedbackModal implement dialog ARIA, focus trap, scroll lock, and accessible controls", () => {
    const addonContent = readFileSync(
      resolve(
        process.cwd(),
        "src/features/customer/components/AddTodayAddonModal.tsx",
      ),
      "utf-8",
    );
    expect(addonContent).toContain('role="dialog"');
    expect(addonContent).toContain('aria-modal="true"');
    expect(addonContent).toContain("useFocusTrap");
    expect(addonContent).toContain("useScrollLock");
    expect(addonContent).toContain('aria-label={t("common.decreaseQty")}');
    expect(addonContent).toContain('aria-label={t("common.increaseQty")}');
    expect(addonContent).toContain("min-w-[44px] min-h-[44px]");
    expect(addonContent).toContain("aria-pressed={isSelected}");

    const feedbackContent = readFileSync(
      resolve(
        process.cwd(),
        "src/features/customer/components/FeedbackModal.tsx",
      ),
      "utf-8",
    );
    expect(feedbackContent).toContain('role="dialog"');
    expect(feedbackContent).toContain('aria-modal="true"');
    expect(feedbackContent).toContain("useFocusTrap");
    expect(feedbackContent).toContain("useScrollLock");
  });

  it("SubscriptionWizardPage shows Step X of 4, redirects to /dashboard, and avoids render-phase setState", () => {
    const content = readFileSync(
      resolve(
        process.cwd(),
        "src/features/customer/pages/SubscriptionWizardPage.tsx",
      ),
      "utf-8",
    );
    expect(content).toContain("Step {step} of 4");
    expect(content).not.toContain("Step {step} of 3");
    expect(content).not.toContain("/customer/dashboard");
    expect(content).toContain('navigate("/dashboard")');
    expect(content).toContain("useEffect(");
  });

  it("PauseDeliveryModal blocks Sunday dates consistently and uses pricingService", () => {
    const content = readFileSync(
      resolve(
        process.cwd(),
        "src/features/customer/components/PauseDeliveryModal.tsx",
      ),
      "utf-8",
    );
    expect(content).toContain("isSundayDateStr");
    expect(content).toContain("pricingService.calculateAggregatedAmount");
  });

  it("EditSubscriptionModal restricts customers to quantity and option swaps without slot toggling", () => {
    const content = readFileSync(
      resolve(
        process.cwd(),
        "src/features/customer/components/EditSubscriptionModal.tsx",
      ),
      "utf-8",
    );
    expect(content).not.toContain("toggleMeal(");
    expect(content).toContain("subscription.mealPreferences.map");
  });

  it("DesktopSignupPage has aria-label and 44px touch targets on password toggles", () => {
    const content = readFileSync(
      resolve(
        process.cwd(),
        "src/features/auth/pages/DesktopSignupPage.tsx",
      ),
      "utf-8",
    );
    expect(content).toContain('showPassword ? "Hide password" : "Show password"');
    expect(content).toContain('"Hide confirm password"');
    expect(content).toContain("min-w-[44px] min-h-[44px]");
  });

  it("DailyMenuListPage gates Publish and Archive behind admin role", () => {
    const content = readFileSync(
      resolve(
        process.cwd(),
        "src/features/kitchen/pages/DailyMenuListPage.tsx",
      ),
      "utf-8",
    );
    expect(content).toContain('role === "admin"');
  });

  it("EditSubscriptionModal filters active selectable options, defaults to null, and skips no-op saves", () => {
    const content = readFileSync(
      resolve(
        process.cwd(),
        "src/features/customer/components/EditSubscriptionModal.tsx",
      ),
      "utf-8",
    );
    expect(content).toContain("o.isActive !== false && o.isCustomerSelectable !== false");
    expect(content).toContain('t("customer.toast.noChanges")');
  });

  it("ManualPaymentPanel hides bank_transfer when bank details are absent and labels close button", () => {
    const content = readFileSync(
      resolve(
        process.cwd(),
        "src/features/customer/components/ManualPaymentPanel.tsx",
      ),
      "utf-8",
    );
    expect(content).toContain('aria-label="Close"');
    expect(content).toContain('.filter((method) => method !== "bank_transfer" || hasBankDetails)');
  });
});

describe("Customer UI Behavioral Regressions (R4.12, R4.13, R4.14, R5.13)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    mockSubscriptionState.data = null;
    mockMealPlansState.data = [];
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("R4.12: EditSubscriptionModal falls back to plan.pricePerDay when snapshot and pricingMatrix are absent", async () => {
    const { EditSubscriptionModal } = await import("../components/EditSubscriptionModal");

    const baseSub = {
      id: "sub-edit-1",
      customerId: "cust-ui-1",
      planId: "plan-1",
      quantity: 2,
      mealPreferences: [{ mealType: "lunch", selectedOptionId: "opt-1" }],
    } as any;

    const planWithoutMatrix = {
      id: "plan-1",
      name: "Basic",
      pricePerDay: 120,
      mealSlots: [
        {
          mealType: "lunch",
          isCustomerSelectable: true,
          options: [{ id: "opt-1", label: "Rice & Sambar", items: ["Rice"] }],
        },
      ],
    } as any;

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <EditSubscriptionModal
            subscription={baseSub}
            plan={planWithoutMatrix}
            onClose={vi.fn()}
          />
        </QueryClientProvider>,
      );
    });

    // Fallback to plan.pricePerDay (120) * quantity (2) = ₹240
    expect(container.textContent).toContain("₹240");

    // When pricePerDaySnapshot exists, it takes precedence over plan.pricePerDay and pricingMatrix
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <EditSubscriptionModal
            subscription={{ ...baseSub, pricePerDaySnapshot: 95 }}
            plan={{ ...planWithoutMatrix, pricingMatrix: { lunch: 150 } }}
            onClose={vi.fn()}
          />
        </QueryClientProvider>,
      );
    });
    expect(container.textContent).toContain("₹190");
  }, 15000);

  it("R4.13: PaymentHistoryPage clears submittingInvoiceIds on rejection even after ManualPaymentPanel unmounts mid-flight", async () => {
    const { PaymentHistoryPage } = await import("../pages/PaymentHistoryPage");

    let rejectMutation!: (err: Error) => void;
    mockMutateAsync.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectMutation = reject;
        }),
    );

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <PaymentHistoryPage />
        </QueryClientProvider>,
      );
    });

    // Open ManualPaymentPanel for inv-ui-1
    const payBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Pay Bill"),
    );
    expect(payBtn).toBeTruthy();

    await act(async () => {
      payBtn!.click();
    });

    // Enter reference number and submit
    const refInput = container.querySelector(
      'input[placeholder*="UTR"]',
    ) as HTMLInputElement;
    expect(refInput).toBeTruthy();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(refInput, "UTR-UNMOUNT-1");
      refInput.dispatchEvent(new Event("input", { bubbles: true }));
      refInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const form = container.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    // Unmount ManualPaymentPanel mid-flight by clicking Cancel in PaymentHistoryPage
    const cancelPanelBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Cancel",
    );
    expect(cancelPanelBtn).toBeTruthy();
    await act(async () => {
      cancelPanelBtn!.click();
    });

    expect(container.querySelector("form")).toBeNull();

    // Reject the in-flight mutation after unmount
    await act(async () => {
      rejectMutation(new Error("Network timeout"));
      await Promise.resolve();
    });

    // Reopen ManualPaymentPanel for the same invoice; Submit Payment must NOT remain disabled
    const payBtnAgain = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Pay Bill"),
    );
    await act(async () => {
      payBtnAgain!.click();
    });

    const submitBtn = container.querySelector(
      'button[type="submit"]',
    ) as HTMLButtonElement;
    expect(submitBtn).toBeTruthy();
    expect(submitBtn.disabled).toBe(false);
  }, 15000);

  it("R4.14: SubscriptionWizardPage blocks advancing when an enabled lunch/dinner slot lacks a valid customer-selectable option", async () => {
    const { SubscriptionWizardPage } = await import("../pages/SubscriptionWizardPage");

    mockMealPlansState.data = [
      {
        id: "plan-no-opt",
        tier: "regular",
        name: "Regular Plan",
        pricePerDay: 200,
        mealSlots: [
          {
            mealType: "lunch",
            isCustomerSelectable: true,
            options: [
              { id: "opt-off", label: "Disabled Lunch", items: ["Rice"], isActive: false },
            ],
          },
          {
            mealType: "dinner",
            isCustomerSelectable: true,
            options: [
              { id: "opt-din", label: "Chapati", items: ["Chapati"], isActive: true },
            ],
          },
        ],
      },
    ];

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <SubscriptionWizardPage />
        </QueryClientProvider>,
      );
    });

    const continueBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Continue to Address"),
    ) as HTMLButtonElement;
    expect(continueBtn).toBeTruthy();
    expect(continueBtn.disabled).toBe(true);
    expect(container.textContent).toContain("Step 1 of 4");
  }, 15000);

  it("R5.13: SubscriptionDetailsPage customer self-resume queues unskipRequests and invokes restoreOrdersForUnskipDay(..., false)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-01T09:00:00+05:30")); // Saturday 09:00 IST, before lunch cutoff (10:30 IST)
    try {
      const { SubscriptionDetailsPage } = await import("../pages/SubscriptionDetailsPage");
      const { setDoc, getDoc } = await import("firebase/firestore");
      const { orderService } = await import("@/shared/services/business/orderService");
      const { subscriptionService } = await import(
        "@/shared/services/business/subscriptionService"
      );

      vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as any);
      vi.mocked(setDoc).mockResolvedValue(undefined as any);

      mockSubscriptionState.data = {
        id: "sub-resume-1",
        customerId: "cust-ui-1",
        planId: "plan-1",
        planTier: "regular",
        status: "active",
        startDate: "2020-01-01",
        endDate: "2099-12-31",
        pauseStartDate: "2026-08-01",
        pauseEndDate: "2026-08-10",
        quantity: 1,
        deliveryAddressId: "addr-1",
        billingCycle: "monthly",
        mealPreferences: [{ mealType: "lunch", selectedOptionId: "opt-l" }],
      };
      mockMealPlansState.data = [
        {
          id: "plan-1",
          name: "Regular",
          mealSlots: [
            {
              mealType: "lunch",
              isCustomerSelectable: true,
              options: [{ id: "opt-l", label: "South Meal", items: ["Rice"] }],
            },
          ],
        },
      ];

      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <SubscriptionDetailsPage />
          </QueryClientProvider>,
        );
      });

      const resumeBtn = Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent?.includes("Cancel Scheduled Pause"),
      );
      expect(resumeBtn).toBeTruthy();

      await act(async () => {
        resumeBtn!.click();
      });

      expect(setDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          customerId: "cust-ui-1",
          subscriptionId: "sub-resume-1",
          date: "2026-08-01",
          mealTypes: ["lunch"],
          status: "pending",
        }),
      );
      expect(orderService.restoreOrdersForUnskipDay).toHaveBeenCalledWith(
        "cust-ui-1",
        "sub-resume-1",
        "2026-08-01",
        ["lunch"],
        false,
      );
      expect(subscriptionService.resumeSubscription).toHaveBeenCalledWith(
        mockSubscriptionState.data,
      );
    } finally {
      vi.useRealTimers();
    }
  }, 15000);
});
