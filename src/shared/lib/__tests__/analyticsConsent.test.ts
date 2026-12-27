import { describe, it, expect, beforeEach } from "vitest";
import {
  ANALYTICS_CONSENT_STORAGE_KEY,
  getAnalyticsConsent,
  hasAnalyticsConsent,
  setAnalyticsConsent,
} from "../analyticsConsent";

describe("analyticsConsent", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("defaults to null / false when no consent is stored", () => {
    expect(getAnalyticsConsent()).toBeNull();
    expect(hasAnalyticsConsent()).toBe(false);
  });

  it("persists granted and denied consent choices", () => {
    setAnalyticsConsent("granted");
    expect(window.localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY)).toBe(
      "granted",
    );
    expect(getAnalyticsConsent()).toBe("granted");
    expect(hasAnalyticsConsent()).toBe(true);

    setAnalyticsConsent("denied");
    expect(getAnalyticsConsent()).toBe("denied");
    expect(hasAnalyticsConsent()).toBe(false);
  });

  it("ignores invalid stored values", () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, "invalid");
    expect(getAnalyticsConsent()).toBeNull();
    expect(hasAnalyticsConsent()).toBe(false);
  });
});
