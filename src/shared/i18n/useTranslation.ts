import { useContext } from "react";
import { LanguageContext, type LanguageContextValue } from "./languageContextDef";

export function useTranslation(): LanguageContextValue {
  return useContext(LanguageContext);
}
