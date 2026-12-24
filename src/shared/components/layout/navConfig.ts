import {
  LayoutDashboard,
  Compass,
  ReceiptText,
  CreditCard,
  ChefHat,
  Truck,
  TrendingUp,
  Users,
  Package,
  Settings,
  BookOpen,
  Activity,
  UserCheck,
  Map,
  CalendarX,
  CheckCircle,
  MessageSquare,
  ClipboardList,
  Bell,
  Smartphone,
  IndianRupee,
  Utensils,
  UtensilsCrossed,
  AlertTriangle,
  type LucideIcon,
} from "lucide-react";
import { ROLES, type Role } from "@/shared/constants/roles";
import type { TranslationKey } from "@/shared/i18n/locales/en";

export interface NavItem {
  label: string;
  labelKey: TranslationKey;
  to: string;
  icon: LucideIcon;
}

export interface NavGroup {
  groupLabel?: string;
  groupLabelKey?: TranslationKey;
  items: NavItem[];
}

export const NAV_ITEMS_BY_ROLE: Record<Role, NavGroup[]> = {
  [ROLES.ADMIN]: [
    {
      items: [{ label: "Dashboard", labelKey: "nav.dashboard", to: "/dashboard", icon: LayoutDashboard }],
    },
    {
      groupLabel: "CRM",
      groupLabelKey: "nav.crm",
      items: [
        { label: "Customers", labelKey: "nav.customers", to: "/admin/customers", icon: Users },
        { label: "Subscriptions", labelKey: "nav.subscriptions", to: "/admin/subscriptions", icon: Compass },
      ],
    },
    {
      groupLabel: "Operations",
      groupLabelKey: "nav.operations",
      items: [
        { label: "Orders", labelKey: "nav.orders", to: "/admin/orders", icon: Package },
        { label: "Kitchen", labelKey: "nav.kitchen", to: "/admin/kitchen", icon: ChefHat },
        { label: "Daily Menus", labelKey: "nav.dailyMenus", to: "/admin/menus", icon: BookOpen },
        { label: "Meal Plans", labelKey: "nav.mealPlans", to: "/admin/meal-plans", icon: UtensilsCrossed },
        { label: "Add-ons", labelKey: "nav.addons", to: "/admin/addons", icon: Utensils },
        { label: "Pricing", labelKey: "nav.pricing", to: "/admin/pricing", icon: IndianRupee },
        { label: "Delivery", labelKey: "nav.delivery", to: "/admin/delivery", icon: Truck },
        { label: "Holidays", labelKey: "nav.holidays", to: "/admin/holidays", icon: CalendarX },
      ],
    },
    {
      groupLabel: "Finance & HR",
      groupLabelKey: "nav.financeHr",
      items: [
        { label: "Accounts", labelKey: "nav.accounts", to: "/admin/accounts", icon: ReceiptText },
        {
          label: "Payment Verification",
          labelKey: "nav.paymentVerification",
          to: "/admin/payment-verification",
          icon: CheckCircle,
        },
        { label: "Payroll", labelKey: "nav.payroll", to: "/admin/payroll", icon: CreditCard },
        { label: "Advances", labelKey: "nav.advances", to: "/admin/salary-advances", icon: CreditCard },
        { label: "Staff", labelKey: "nav.staff", to: "/admin/staff", icon: Users },
      ],
    },
    {
      groupLabel: "System",
      groupLabelKey: "nav.system",
      items: [
        { label: "Notifications", labelKey: "nav.notifications", to: "/admin/notifications", icon: Bell },
        { label: "Failure Queue", labelKey: "nav.failureQueue", to: "/admin/failure-queue", icon: AlertTriangle },
        { label: "Complaints", labelKey: "nav.complaints", to: "/admin/complaints", icon: MessageSquare },
        { label: "Audit Logs", labelKey: "nav.auditLogs", to: "/admin/audit", icon: ClipboardList },
        { label: "Analytics", labelKey: "nav.analytics", to: "/admin/analytics", icon: TrendingUp },
        { label: "Zones", labelKey: "nav.zones", to: "/admin/zones", icon: Map },
        { label: "Settings", labelKey: "nav.settings", to: "/admin/settings", icon: Settings },
      ],
    },
  ],
  [ROLES.CUSTOMER]: [
    {
      items: [{ label: "Dashboard", labelKey: "nav.dashboard", to: "/dashboard", icon: LayoutDashboard }],
    },
    {
      groupLabel: "Meal Plans",
      groupLabelKey: "nav.mealPlans",
      items: [
        { label: "Browse Plans", labelKey: "nav.browsePlans", to: "/customer/plans", icon: Compass },
        {
          label: "My Subscription",
          labelKey: "nav.mySubscription",
          to: "/customer/subscription",
          icon: ReceiptText,
        },
        { label: "Order History", labelKey: "nav.orderHistory", to: "/customer/orders", icon: Package },
        { label: "Get App", labelKey: "nav.getApp", to: "#get-app", icon: Smartphone },
      ],
    },
    {
      groupLabel: "Account",
      groupLabelKey: "nav.account",
      items: [
        { label: "My Profile", labelKey: "nav.myProfile", to: "/customer/profile", icon: UserCheck },
        {
          label: "Billing & Payments",
          labelKey: "nav.billingPayments",
          to: "/customer/payments",
          icon: CreditCard,
        },
        {
          label: "My Feedback",
          labelKey: "nav.myFeedback",
          to: "/customer/feedback",
          icon: MessageSquare,
        },
        {
          label: "Notifications",
          labelKey: "nav.notifications",
          to: "/customer/notifications",
          icon: Activity,
        },
      ],
    },
  ],
  [ROLES.KITCHEN]: [
    {
      items: [{ label: "Dashboard", labelKey: "nav.dashboard", to: "/dashboard", icon: LayoutDashboard }],
    },
    {
      groupLabel: "Kitchen",
      groupLabelKey: "nav.kitchen",
      items: [
        { label: "Production Board", labelKey: "nav.productionBoard", to: "/kitchen/production", icon: ChefHat },
        { label: "Daily Menus", labelKey: "nav.dailyMenus", to: "/kitchen/menus", icon: BookOpen },
      ],
    },
  ],
  [ROLES.DELIVERY_PARTNER]: [
    {
      items: [
        { label: "Dashboard", labelKey: "nav.dashboard", to: "/dashboard", icon: LayoutDashboard },
        { label: "My Route", labelKey: "nav.myRoute", to: "/delivery", icon: Truck },
      ],
    },
  ],
  [ROLES.ACCOUNTS]: [
    {
      items: [{ label: "Dashboard", labelKey: "nav.dashboard", to: "/dashboard", icon: LayoutDashboard }],
    },
    {
      groupLabel: "Finance",
      groupLabelKey: "nav.finance",
      items: [
        {
          label: "Business Analytics",
          labelKey: "nav.businessAnalytics",
          to: "/accounts/analytics",
          icon: TrendingUp,
        },
        { label: "Accounts", labelKey: "nav.accounts", to: "/admin/accounts", icon: ReceiptText },
        { label: "Payroll", labelKey: "nav.payroll", to: "/admin/payroll", icon: ReceiptText },
        { label: "Advances", labelKey: "nav.advances", to: "/admin/salary-advances", icon: CreditCard },
      ],
    },
  ],
};
