import { useState } from "react";
import {
  getAnalyticsConsent,
  setAnalyticsConsent,
  type AnalyticsConsentStatus,
} from "@/shared/lib/analyticsConsent";
import { initAnalytics } from "@/shared/lib/firebase";

/**
 * Lightweight India DPDP Act 2023 consent banner for non-essential analytics.
 * Essential authentication tokens and IndexedDB offline cache remain active.
 */
export function AnalyticsConsentBanner() {
  const [consent, setConsent] = useState<AnalyticsConsentStatus>(() =>
    getAnalyticsConsent(),
  );

  // Firebase Analytics is disabled in emulator mode, so no consent prompt is needed there.
  if (
    consent !== null ||
    import.meta.env.VITE_USE_FIREBASE_EMULATORS === "true"
  ) {
    return null;
  }

  const handleChoice = (choice: "granted" | "denied") => {
    setAnalyticsConsent(choice);
    setConsent(choice);
    if (choice === "granted") {
      void initAnalytics();
    }
  };

  return (
    <div
      role="region"
      aria-label="Analytics consent"
      className="fixed bottom-20 sm:bottom-4 left-4 right-4 sm:right-auto lg:left-[276px] sm:max-w-sm z-30 rounded-2xl border border-rice-200 bg-white/95 backdrop-blur-md shadow-lg p-4 text-xs text-ink-700"
    >
      <p className="leading-relaxed">
        We use essential storage for sign-in and offline access. With your
        permission, we also use Firebase Analytics to improve app reliability.{" "}
        <a
          href="/privacy"
          className="text-leaf-700 font-medium hover:underline"
        >
          Privacy Policy
        </a>
      </p>
      <div className="mt-3 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => handleChoice("denied")}
          className="px-3 py-1.5 rounded-lg border border-rice-300 bg-rice-50 text-ink-700 font-medium hover:bg-rice-100 transition-colors"
        >
          Essential Only
        </button>
        <button
          type="button"
          onClick={() => handleChoice("granted")}
          className="px-3 py-1.5 rounded-lg bg-leaf-600 text-white font-medium hover:bg-leaf-700 transition-colors"
        >
          Accept Analytics
        </button>
      </div>
    </div>
  );
}
