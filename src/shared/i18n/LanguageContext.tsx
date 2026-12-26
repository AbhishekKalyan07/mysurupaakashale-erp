import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import en, { type TranslationKey } from "./locales/en";
import {
  interpolate,
  LanguageContext,
  LOCALE_MAP,
  type Language,
  type LanguageContextValue,
  type TranslationParams,
} from "./languageContextDef";

const STORAGE_KEY = "mp_language";

function readStoredLanguage(): Language {
  try {
    const stored = typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEY) : null;
    return stored === "kn" ? "kn" : "en";
  } catch {
    return "en";
  }
}

function persistLanguage(lang: Language): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, lang);
    }
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function syncHtmlLang(lang: Language): void {
  if (typeof document !== "undefined") {
    document.documentElement.lang = lang;
  }
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<Language>(readStoredLanguage);
  const [knDictionary, setKnDictionary] = useState<Record<TranslationKey, string> | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const latestLanguageRef = useRef<Language>(language);

  const loadKannada = useCallback(async () => {
    if (knDictionary) return;
    setIsLoading(true);
    try {
      const mod = await import("./locales/kn");
      setKnDictionary(mod.default);
    } catch {
      if (latestLanguageRef.current === "kn") {
        latestLanguageRef.current = "en";
        setLanguageState("en");
        syncHtmlLang("en");
      }
    } finally {
      setIsLoading(false);
    }
  }, [knDictionary]);

  useEffect(() => {
    syncHtmlLang(language);
    if (language === "kn" && !knDictionary) {
      void loadKannada();
    }
  }, [language, knDictionary, loadKannada]);

  const setLanguage = useCallback(
    (nextLang: Language) => {
      latestLanguageRef.current = nextLang;
      setLanguageState(nextLang);
      persistLanguage(nextLang);
      syncHtmlLang(nextLang);
      if (nextLang === "kn" && !knDictionary) {
        void loadKannada();
      }
    },
    [knDictionary, loadKannada]
  );

  const t = useCallback(
    (key: TranslationKey, params?: TranslationParams): string => {
      const dict = language === "kn" && knDictionary ? knDictionary : en;
      const template = dict[key] ?? en[key] ?? key;
      return interpolate(template, params);
    },
    [language, knDictionary]
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      locale: LOCALE_MAP[language],
      setLanguage,
      t,
      isLoading,
    }),
    [language, setLanguage, t, isLoading]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}
