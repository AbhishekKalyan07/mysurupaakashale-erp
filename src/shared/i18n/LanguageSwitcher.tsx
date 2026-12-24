import { Languages } from "lucide-react";
import { useTranslation } from "./LanguageContext";

interface LanguageSwitcherProps {
  compact?: boolean;
  className?: string;
}

export function LanguageSwitcher({ compact = false, className = "" }: LanguageSwitcherProps) {
  const { language, setLanguage, isLoading, t } = useTranslation();

  return (
    <div
      role="group"
      aria-label={t("common.language")}
      className={`inline-flex items-center rounded-lg border border-border bg-surface-2 p-0.5 ${className}`}
    >
      {!compact && (
        <span className="px-1.5 text-text-muted" aria-hidden="true">
          <Languages className="h-3.5 w-3.5" />
        </span>
      )}
      <button
        type="button"
        onClick={() => setLanguage("en")}
        aria-pressed={language === "en"}
        disabled={isLoading && language === "en"}
        className={`rounded-md px-2 py-1 text-xs font-semibold transition-colors ${
          language === "en"
            ? "bg-card text-primary shadow-xs"
            : "text-text-muted hover:text-text"
        }`}
      >
        EN
      </button>
      <button
        type="button"
        onClick={() => setLanguage("kn")}
        aria-pressed={language === "kn"}
        disabled={isLoading && language === "kn"}
        className={`rounded-md px-2 py-1 text-xs font-semibold transition-colors ${
          language === "kn"
            ? "bg-card text-primary shadow-xs"
            : "text-text-muted hover:text-text"
        }`}
      >
        {isLoading && language === "kn" ? "..." : "ಕನ್ನಡ"}
      </button>
    </div>
  );
}
