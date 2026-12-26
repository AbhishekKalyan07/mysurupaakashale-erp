import { createContext } from "react";
import en, { type TranslationKey } from "./locales/en";

export type Language = "en" | "kn";
export type TranslationParams = Record<string, string | number>;

export const LOCALE_MAP: Record<Language, string> = {
  en: "en-IN",
  kn: "kn-IN",
};

export interface LanguageContextValue {
  language: Language;
  locale: string;
  setLanguage: (lang: Language) => void;
  t: (key: TranslationKey, params?: TranslationParams) => string;
  isLoading: boolean;
}

export function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = params[key];
    return value !== undefined ? String(value) : match;
  });
}

const defaultTranslate = (key: TranslationKey, params?: TranslationParams): string =>
  interpolate(en[key] ?? key, params);

const DEFAULT_CONTEXT: LanguageContextValue = {
  language: "en",
  locale: LOCALE_MAP.en,
  setLanguage: () => {},
  t: defaultTranslate,
  isLoading: false,
};

export const LanguageContext = createContext<LanguageContextValue>(DEFAULT_CONTEXT);
