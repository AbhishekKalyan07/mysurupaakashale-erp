export type AnalyticsConsentStatus = "granted" | "denied" | null;

export const ANALYTICS_CONSENT_STORAGE_KEY = "mp_analytics_consent";

export function getAnalyticsConsent(): AnalyticsConsentStatus {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY);
    if (raw === "granted" || raw === "denied") {
      return raw;
    }
  } catch {
    // Ignore storage access errors (private browsing / restricted storage)
  }
  return null;
}

export function hasAnalyticsConsent(): boolean {
  return getAnalyticsConsent() === "granted";
}

export function setAnalyticsConsent(status: "granted" | "denied"): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, status);
  } catch {
    // Ignore storage access errors
  }
}
