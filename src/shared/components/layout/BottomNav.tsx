import { useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  LayoutDashboard,
  Package,
  ChefHat,
  Truck,
  MoreHorizontal,
  Users,
  BarChart3,
  Settings,
  CreditCard,
  ClipboardList,
  UserCheck,
  X,
  Receipt,
  CalendarX,
  Bell,
  Smartphone,
  MessageSquare,
} from "lucide-react";
import { cn } from "@/shared/lib/cn";
import type { Role } from "@/shared/constants/roles";
import { ROLES } from "@/shared/constants/roles";
import { usePWAInstall } from "@/shared/hooks/usePWAInstall";
import { useTranslation } from "@/shared/i18n/LanguageContext";
import type { TranslationKey } from "@/shared/i18n/locales/en";

interface BottomNavTab {
  label: string;
  labelKey: TranslationKey;
  to: string;
  icon: React.ElementType;
  activeIcon?: React.ElementType;
}

interface MoreMenuItem {
  label: string;
  labelKey: TranslationKey;
  to: string;
  icon: React.ElementType;
}

// ─────────────────────────────────────────────────────────────────────────────
// Role-specific Bottom Tabs (max 4 + More)
// ─────────────────────────────────────────────────────────────────────────────

const BOTTOM_TABS_BY_ROLE: Record<Role, BottomNavTab[]> = {
  [ROLES.ADMIN]: [
    { label: "Dashboard", labelKey: "nav.dashboard", to: "/dashboard", icon: LayoutDashboard },
    { label: "Orders", labelKey: "nav.orders", to: "/admin/orders", icon: Package },
    { label: "Kitchen", labelKey: "nav.kitchen", to: "/admin/kitchen", icon: ChefHat },
    { label: "Delivery", labelKey: "nav.delivery", to: "/admin/delivery", icon: Truck },
  ],
  [ROLES.KITCHEN]: [
    { label: "Dashboard", labelKey: "nav.dashboard", to: "/dashboard", icon: LayoutDashboard },
    { label: "Production", labelKey: "nav.production", to: "/kitchen/production", icon: ChefHat },
    { label: "Menus", labelKey: "nav.menus", to: "/kitchen/menus", icon: ClipboardList },
  ],
  [ROLES.DELIVERY_PARTNER]: [
    { label: "Dashboard", labelKey: "nav.dashboard", to: "/dashboard", icon: LayoutDashboard },
    { label: "My Route", labelKey: "nav.myRoute", to: "/delivery", icon: Truck },
  ],
  [ROLES.CUSTOMER]: [
    { label: "Home", labelKey: "nav.home", to: "/dashboard", icon: LayoutDashboard },
    { label: "Plans", labelKey: "nav.plans", to: "/customer/plans", icon: Package },
    { label: "Subscription", labelKey: "nav.subscription", to: "/customer/subscription", icon: Receipt },
    { label: "Profile", labelKey: "nav.profile", to: "/customer/profile", icon: UserCheck },
  ],
  [ROLES.ACCOUNTS]: [
    { label: "Dashboard", labelKey: "nav.dashboard", to: "/dashboard", icon: LayoutDashboard },
    { label: "Payroll", labelKey: "nav.payroll", to: "/admin/payroll", icon: CreditCard },
    { label: "Analytics", labelKey: "nav.analytics", to: "/accounts/analytics", icon: BarChart3 },
  ],
};

// "More" menu items by role
const MORE_ITEMS_BY_ROLE: Record<Role, MoreMenuItem[]> = {
  [ROLES.ADMIN]: [
    { label: "Notifications", labelKey: "nav.notifications", to: "/admin/notifications", icon: Bell },
    { label: "Customers", labelKey: "nav.customers", to: "/admin/customers", icon: Users },
    { label: "Subscriptions", labelKey: "nav.subscriptions", to: "/admin/subscriptions", icon: ClipboardList },
    { label: "Payments", labelKey: "nav.payments", to: "/admin/payments", icon: Receipt },
    { label: "Staff", labelKey: "nav.staff", to: "/admin/staff", icon: UserCheck },
    { label: "Menus", labelKey: "nav.menus", to: "/admin/menus", icon: ClipboardList },
    { label: "Holidays", labelKey: "nav.holidays", to: "/admin/holidays", icon: CalendarX },
    { label: "Accounts", labelKey: "nav.accounts", to: "/admin/accounts", icon: CreditCard },
    { label: "Analytics", labelKey: "nav.analytics", to: "/admin/analytics", icon: BarChart3 },
    { label: "Complaints", labelKey: "nav.complaints", to: "/admin/complaints", icon: Receipt },
    { label: "Audit Logs", labelKey: "nav.auditLogs", to: "/admin/audit", icon: ClipboardList },
    { label: "Zones", labelKey: "nav.zones", to: "/admin/zones", icon: Settings },
    { label: "Settings", labelKey: "nav.settings", to: "/admin/settings", icon: Settings },
  ],
  [ROLES.KITCHEN]: [],
  [ROLES.DELIVERY_PARTNER]: [],
  [ROLES.CUSTOMER]: [
    { label: "Notifications", labelKey: "nav.notifications", to: "/customer/notifications", icon: Bell },
    { label: "Billing & Payments", labelKey: "nav.billingPayments", to: "/customer/payments", icon: CreditCard },
    { label: "Order History", labelKey: "nav.orderHistory", to: "/customer/orders", icon: Package },
    { label: "My Feedback", labelKey: "nav.myFeedback", to: "/customer/feedback", icon: MessageSquare },
    { label: "Get App", labelKey: "nav.getApp", to: "#get-app", icon: Smartphone },
  ],
  [ROLES.ACCOUNTS]: [],
};

// ─────────────────────────────────────────────────────────────────────────────
// BottomNav
// ─────────────────────────────────────────────────────────────────────────────

interface BottomNavProps {
  role: Role;
}

export function BottomNav({ role }: BottomNavProps) {
  const [showMore, setShowMore] = useState(false);
  const navigate = useNavigate();
  const { triggerInstall } = usePWAInstall();
  const { t } = useTranslation();

  const tabs = BOTTOM_TABS_BY_ROLE[role] ?? [];
  const moreItems = MORE_ITEMS_BY_ROLE[role] ?? [];
  const hasMore = moreItems.length > 0;

  return (
    <>
      {/* More Drawer & Backdrop (rendered ONLY if role has more menu items) */}
      {hasMore && (
        <>
          <div
            className={cn(
              "fixed inset-0 z-40 bg-primary/40 backdrop-blur-sm lg:hidden transition-all duration-300",
              showMore
                ? "opacity-100 pointer-events-auto"
                : "opacity-0 pointer-events-none invisible",
            )}
            onClick={() => setShowMore(false)}
          />

          <div
            className={cn(
              "fixed bottom-[calc(60px+env(safe-area-inset-bottom,0px))] left-0 right-0 z-50 bg-card rounded-t-[24px] border-t border-border shadow-xl lg:hidden transition-all duration-300 ease-in-out max-h-[80vh] overflow-y-auto",
              showMore
                ? "translate-y-0 opacity-100 pointer-events-auto"
                : "translate-y-full opacity-0 pointer-events-none invisible",
            )}
          >
            <div className="flex items-center justify-between px-5 pt-4 pb-2">
              <h2 className="font-display font-bold text-base text-text">
                {t("nav.more")}
              </h2>
              <button
                aria-label={t("nav.closeMenu")}
                onClick={() => setShowMore(false)}
                className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-surface-2 text-text-muted hover:bg-surface-3 transition-colors"
              >
                <X size={16} />
              </button>
            </div>
            <div className="px-4 pb-4 grid grid-cols-3 gap-2">
              {moreItems.map((item) => {
                const isGetApp = item.to === "#get-app";
                const itemLabel = t(item.labelKey);
                return (
                  <button
                    aria-label={itemLabel}
                    key={item.to}
                    onClick={() => {
                      if (isGetApp) {
                        triggerInstall();
                      } else {
                        navigate(item.to);
                      }
                      setShowMore(false);
                    }}
                    className="flex flex-col items-center gap-1.5 p-3 rounded-[16px] bg-surface-2 hover:bg-pastel-lavender hover:text-secondary transition-colors group"
                  >
                    <item.icon
                      size={22}
                      className="text-text-muted group-hover:text-secondary transition-colors"
                    />
                    <span className="text-xs font-semibold text-text-muted group-hover:text-secondary transition-colors leading-tight text-center">
                      {itemLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* Bottom Tab Bar */}
      <nav
        aria-label={t("nav.mobileNav")}
        className="fixed bottom-0 left-0 right-0 z-40 lg:hidden bg-card/95 backdrop-blur-md border-t border-border"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <div className="flex items-stretch h-[60px]">
          {tabs.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.to === "/dashboard"}
              className={({ isActive }) =>
                cn(
                  "flex flex-col items-center justify-center flex-1 gap-0.5 px-1 pt-2 pb-1 transition-colors relative",
                  isActive ? "text-primary" : "text-text-muted",
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <div className="absolute -bottom-[1px] left-1/2 -translate-x-1/2 w-10 h-1 rounded-t-full bg-gold animate-in fade-in" />
                  )}
                  <tab.icon
                    size={24}
                    strokeWidth={isActive ? 2.5 : 1.8}
                    fill={isActive ? "currentColor" : "none"}
                    className={cn(
                      "transition-colors mb-0.5",
                      isActive ? "text-primary" : "text-text-muted",
                    )}
                  />
                  <span
                    className={cn(
                      "font-bold leading-tight transition-colors",
                      isActive
                        ? "text-primary text-[11px]"
                        : "text-text-muted text-[10px]",
                    )}
                  >
                    {t(tab.labelKey)}
                  </span>
                </>
              )}
            </NavLink>
          ))}

          {/* More Tab */}
          {hasMore && (
            <button
              onClick={() => setShowMore(!showMore)}
              className={cn(
                "flex flex-col items-center justify-center flex-1 gap-0.5 px-1 pt-2 pb-1 transition-colors relative",
                showMore ? "text-primary" : "text-text-muted",
              )}
            >
              {showMore && (
                <div className="absolute -bottom-[1px] left-1/2 -translate-x-1/2 w-10 h-1 rounded-t-full bg-gold animate-in fade-in" />
              )}
              <MoreHorizontal
                size={24}
                strokeWidth={showMore ? 2.5 : 1.8}
                fill={showMore ? "currentColor" : "none"}
                className="mb-0.5"
              />
              <span
                className={cn(
                  "font-bold leading-tight transition-colors",
                  showMore ? "text-[11px]" : "text-[10px]",
                )}
              >
                {t("nav.more")}
              </span>
            </button>
          )}
        </div>
      </nav>
    </>
  );
}
