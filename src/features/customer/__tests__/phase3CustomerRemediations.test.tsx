import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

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
    expect(addonContent).toContain('aria-label="Decrease quantity"');
    expect(addonContent).toContain('aria-label="Increase quantity"');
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
    expect(content).toContain("No changes to save.");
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
