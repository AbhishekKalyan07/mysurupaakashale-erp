import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { LanguageProvider } from "../LanguageContext";
import { useTranslation } from "../useTranslation";
import en from "../locales/en";
import kn from "../locales/kn";

function StandaloneConsumer() {
  const { language, locale, t } = useTranslation();
  return React.createElement(
    "div",
    null,
    React.createElement("span", { "data-testid": "lang" }, language),
    React.createElement("span", { "data-testid": "locale" }, locale),
    React.createElement(
      "span",
      { "data-testid": "greeting" },
      t("customer.welcome", { name: "Ramesh" }),
    ),
  );
}

function InteractiveConsumer() {
  const { language, locale, setLanguage, t, isLoading } = useTranslation();
  return React.createElement(
    "div",
    null,
    React.createElement("span", { "data-testid": "lang" }, language),
    React.createElement("span", { "data-testid": "locale" }, locale),
    React.createElement("span", { "data-testid": "loading" }, String(isLoading)),
    React.createElement("span", { "data-testid": "app-name" }, t("common.appName")),
    React.createElement(
      "span",
      { "data-testid": "greeting" },
      t("customer.welcome", { name: "Ananya" }),
    ),
    React.createElement(
      "button",
      { type: "button", "data-testid": "btn-kn", onClick: () => setLanguage("kn") },
      "Switch to Kannada",
    ),
    React.createElement(
      "button",
      { type: "button", "data-testid": "btn-en", onClick: () => setLanguage("en") },
      "Switch to English",
    ),
  );
}

describe("i18n (English & Kannada)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let store: Map<string, string>;

  beforeEach(() => {
    store = new Map<string, string>();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => {
          store.set(k, String(v));
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => {
          store.clear();
        },
      },
    });
    document.documentElement.lang = "en";
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root.unmount();
      });
    }
    container?.remove();
  });

  it("falls back safely to English when used without LanguageProvider", () => {
    act(() => {
      root.render(React.createElement(StandaloneConsumer));
    });
    expect(container.querySelector('[data-testid="lang"]')?.textContent).toBe("en");
    expect(container.querySelector('[data-testid="locale"]')?.textContent).toBe("en-IN");
    expect(container.querySelector('[data-testid="greeting"]')?.textContent).toBe("Welcome, Ramesh");
  });

  it("lazy-loads Kannada, updates localStorage, <html lang>, and interpolates params", async () => {
    await act(async () => {
      root.render(
        React.createElement(
          LanguageProvider,
          null,
          React.createElement(InteractiveConsumer),
        ),
      );
    });

    expect(container.querySelector('[data-testid="lang"]')?.textContent).toBe("en");
    expect(container.querySelector('[data-testid="app-name"]')?.textContent).toBe(
      "Mysuru Paakashale",
    );
    expect(document.documentElement.lang).toBe("en");

    const knBtn = container.querySelector('[data-testid="btn-kn"]') as HTMLButtonElement;
    await act(async () => {
      knBtn.click();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(container.querySelector('[data-testid="app-name"]')?.textContent).toBe(
      "ಮೈಸೂರು ಪಾಕಶಾಲೆ",
    );
    expect(container.querySelector('[data-testid="lang"]')?.textContent).toBe("kn");
    expect(container.querySelector('[data-testid="locale"]')?.textContent).toBe("kn-IN");
    expect(container.querySelector('[data-testid="greeting"]')?.textContent).toBe(
      "ಸ್ವಾಗತ, Ananya",
    );
    expect(window.localStorage.getItem("mp_language")).toBe("kn");
    expect(document.documentElement.lang).toBe("kn");

    const enBtn = container.querySelector('[data-testid="btn-en"]') as HTMLButtonElement;
    await act(async () => {
      enBtn.click();
    });

    expect(container.querySelector('[data-testid="lang"]')?.textContent).toBe("en");
    expect(container.querySelector('[data-testid="app-name"]')?.textContent).toBe(
      "Mysuru Paakashale",
    );
    expect(window.localStorage.getItem("mp_language")).toBe("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("maintains 100% key and placeholder parity between en.ts and kn.ts", () => {
    const enKeys = Object.keys(en).sort();
    const knKeys = Object.keys(kn).sort();
    expect(knKeys).toEqual(enKeys);

    const placeholderRegex = /\{(\w+)\}/g;
    for (const key of enKeys as (keyof typeof en)[]) {
      const enVal = en[key];
      const knVal = kn[key];
      expect(knVal.trim().length).toBeGreaterThan(0);

      const enParams = Array.from(enVal.matchAll(placeholderRegex), (m) => m[1]).sort();
      const knParams = Array.from(knVal.matchAll(placeholderRegex), (m) => m[1]).sort();
      expect(knParams).toEqual(enParams);
    }
  });
});
