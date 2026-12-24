import { useState } from "react";
import { Menu, LogOut } from "lucide-react";
import { PremiumButton } from "@/shared/components/ui/PremiumButton";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { ROLES, type Role } from "@/shared/constants/roles";
import { NotificationBell } from "@/features/notifications/components/NotificationBell";
import { useTranslation } from "@/shared/i18n/LanguageContext";
import { LanguageSwitcher } from "@/shared/i18n/LanguageSwitcher";
import type { TranslationKey } from "@/shared/i18n/locales/en";

interface PremiumNavbarProps {
  onMenuClick: () => void;
  role: Role;
}

export function PremiumNavbar({ onMenuClick, role }: PremiumNavbarProps) {
  const { profile, signOut } = useAuth();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const { t } = useTranslation();

  const showLanguageSwitcher =
    role === ROLES.CUSTOMER ||
    role === ROLES.DELIVERY_PARTNER ||
    role === ROLES.KITCHEN;
  const roleLabel = t(`nav.role.${role}` as TranslationKey);

  const initial = profile?.fullName?.trim().charAt(0).toUpperCase() || "?";

  const handleSignOut = async () => {
    setIsSigningOut(true);
    try {
      await signOut();
    } finally {
      setIsSigningOut(false);
    }
  };

  return (
    <header className="sticky top-0 z-30 flex h-[calc(3.5rem+env(safe-area-inset-top,0px))] lg:h-16 pt-[env(safe-area-inset-top,0px)] lg:pt-0 items-center justify-between bg-card/90 backdrop-blur-md px-4 lg:px-6 border-b border-border">
      {/* Left: hamburger + brand name on mobile */}
      <div className="flex items-center gap-3">
        <button
          onClick={onMenuClick}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 -ml-1 text-text-muted hover:text-primary hover:bg-surface-2 transition-colors rounded-[10px] lg:hidden"
          aria-label={t("nav.openMenu")}
        >
          <Menu size={22} />
        </button>

        {/* Brand shown on mobile only */}
        <div className="flex items-center gap-2 lg:hidden min-w-0">
          <img
            src="/no_bg_logo.png"
            alt="Mysuru Paakashale Logo"
            width="28"
            height="28"
            className="h-7 w-auto shrink-0"
          />
          <div className="min-w-0">
            <p className="font-display text-sm font-bold text-primary leading-tight truncate">
              {t("common.appName")}
            </p>
            <p className="hidden min-[380px]:block text-[10px] uppercase tracking-widest text-gold-dark font-semibold truncate">
              {roleLabel}
            </p>
          </div>
        </div>
      </div>

      {/* Right: language switcher (operational/customer), notification bell + avatar + sign out */}
      <div className="flex items-center gap-2">
        {showLanguageSwitcher && <LanguageSwitcher compact />}
        <NotificationBell
          centerRoute={
            role === "customer"
              ? "/customer/notifications"
              : "/admin/notifications"
          }
        />

        {/* Profile info — hidden on mobile to save space */}
        <div className="hidden sm:flex items-center gap-2 pl-1">
          <div className="text-right hidden md:block">
            <p className="text-sm font-semibold text-text leading-tight">
              {profile?.fullName || t("common.loading")}
            </p>
            {role && (
              <p className="text-[11px] text-text-muted font-medium leading-tight flex items-center justify-end gap-1.5">
                <span>{roleLabel}</span>
                {profile?.displayId && (
                  <span className="font-mono text-[10px] bg-primary/10 text-primary px-1.5 py-0.5 rounded font-bold">
                    {profile.displayId}
                  </span>
                )}
              </p>
            )}
          </div>
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-primary to-secondary font-display text-sm font-bold text-white shadow-xs border-2 border-white">
            {initial}
          </div>
        </div>

        {/* Avatar on mobile only */}
        <div className="sm:hidden flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-primary to-secondary font-bold text-white text-sm shadow-xs border-2 border-white">
          {initial}
        </div>

        <PremiumButton
          variant="ghost"
          size="icon-sm"
          onClick={handleSignOut}
          isLoading={isSigningOut}
          aria-label={t("common.signOut")}
          className="text-text-muted hover:text-danger hover:bg-danger-subtle"
        >
          <LogOut size={17} />
        </PremiumButton>
      </div>
    </header>
  );
}
