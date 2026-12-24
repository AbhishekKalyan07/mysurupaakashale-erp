import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Link, useLocation, type Location } from "react-router-dom";
import { Eye, EyeOff, Mail, Lock, User, Phone } from "lucide-react";

import {
  signUpCustomer,
  mapAuthError,
  signInWithGoogle,
} from "../services/authService";
import { DesktopAuthLayout } from "../components/DesktopAuthLayout";
import type { SignupFormValues } from "../types/auth.types";
import { useTranslation } from "@/shared/i18n/LanguageContext";
import { LanguageSwitcher } from "@/shared/i18n/LanguageSwitcher";

interface ExtendedSignupFormValues extends SignupFormValues {
  agreed: boolean;
}

const signupSchema = z
  .object({
    fullName: z.string().trim().min(2, "Please enter a valid name"),
    email: z
      .string()
      .min(1, "Email is required")
      .trim()
      .toLowerCase()
      .pipe(z.string().email("Enter a valid email address")),
    phone: z
      .string()
      .trim()
      .transform((val) => val.replace(/\D/g, "").slice(-10))
      .refine((val) => /^[6-9]\d{9}$/.test(val), {
        message: "Enter a valid 10-digit mobile number",
      }),
    password: z.string().min(6, "Password must be at least 6 characters"),
    confirmPassword: z.string(),
    agreed: z
      .boolean()
      .refine((val) => val === true, "You must agree to continue"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export function DesktopSignupPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const [formError, setFormError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ExtendedSignupFormValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      fullName: "",
      email: "",
      phone: "",
      password: "",
      confirmPassword: "",
      agreed: false,
    },
  });

  const onSubmit = async (values: ExtendedSignupFormValues) => {
    if (googleLoading) return;
    setFormError(null);
    try {
      await signUpCustomer(
        values.email,
        values.password,
        values.fullName,
        values.phone,
      );
      // GuestRoute wraps /signup and will automatically navigate
      // once status is authenticated and role is resolved.
    } catch (err) {
      setFormError(mapAuthError(err));
    }
  };

  const handleGoogleSignUpClick = async () => {
    if (googleLoading || isSubmitting) return;
    setFormError(null);
    setGoogleLoading(true);
    try {
      const from = (location.state as { from?: Location } | null)?.from;
      if (from) {
        try {
          sessionStorage.setItem(
            "auth_redirect_from",
            `${from.pathname}${from.search || ""}${from.hash || ""}`,
          );
        } catch {}
      }
      await signInWithGoogle();
      // If mobile/PWA, browser redirects away. If desktop popup, GuestRoute redirects.
    } catch (err) {
      setFormError(mapAuthError(err));
      setGoogleLoading(false);
    }
  };

  return (
    <DesktopAuthLayout>
      <div className="w-full bg-white p-6 md:p-8 rounded-[32px] border border-[#e8ded2] shadow-[0_8px_30px_rgb(0,0,0,0.06)] animate-in fade-in duration-500">
        <div className="flex justify-end mb-2">
          <LanguageSwitcher compact />
        </div>
        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="flex flex-col gap-3 w-full"
        >
          <div>
            <h1 className="font-display text-3xl font-bold text-[#2c150c] tracking-tight leading-none">
              {t("auth.createAccount")}
            </h1>
            <p className="text-[15px] text-[#6e584f] font-medium mt-1">
              {t("auth.joinTagline")}
            </p>
          </div>

          <div className="flex flex-col gap-3">
            <div>
              <div className="relative">
                <User className="absolute left-4 top-1/2 -translate-y-1/2 text-[#5a4a44] w-5 h-5" />
                <input
                  type="text"
                  placeholder={t("auth.fullName")}
                  className="h-11 w-full rounded-xl border border-[#e8ded2] bg-white pl-12 pr-4 text-[15px] text-[#2c150c] focus:outline-none focus:border-[#5c1417] focus:ring-1 focus:ring-[#5c1417] transition-all"
                  {...register("fullName")}
                />
              </div>
              {errors.fullName && (
                <p className="text-sm text-red-600 ml-2 mt-1">
                  {errors.fullName.message as string}
                </p>
              )}
            </div>

            <div>
              <div className="relative">
                <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-[#5a4a44] w-5 h-5" />
                <input
                  type="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  placeholder={t("auth.email")}
                  className="lowercase h-11 w-full rounded-xl border border-[#e8ded2] bg-white pl-12 pr-4 text-[15px] text-[#2c150c] focus:outline-none focus:border-[#5c1417] focus:ring-1 focus:ring-[#5c1417] transition-all"
                  {...register("email")}
                />
              </div>
              {errors.email && (
                <p className="text-sm text-red-600 ml-2 mt-1">
                  {errors.email.message as string}
                </p>
              )}
            </div>

            <div>
              <div className="relative">
                <Phone className="absolute left-4 top-1/2 -translate-y-1/2 text-[#5a4a44] w-5 h-5" />
                <input
                  type="tel"
                  placeholder={t("auth.phoneNumber")}
                  className="h-11 w-full rounded-xl border border-[#e8ded2] bg-white pl-12 pr-4 text-[15px] text-[#2c150c] focus:outline-none focus:border-[#5c1417] focus:ring-1 focus:ring-[#5c1417] transition-all"
                  {...register("phone")}
                />
              </div>
              {errors.phone && (
                <p className="text-sm text-red-600 ml-2 mt-1">
                  {errors.phone.message as string}
                </p>
              )}
            </div>

            <div>
              <div className="relative">
                <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-[#5a4a44] w-5 h-5" />
                <input
                  type={showPassword ? "text" : "password"}
                  placeholder={t("auth.password")}
                  className="h-11 w-full rounded-xl border border-[#e8ded2] bg-white pl-12 pr-12 text-[15px] text-[#2c150c] focus:outline-none focus:border-[#5c1417] focus:ring-1 focus:ring-[#5c1417] transition-all"
                  {...register("password")}
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 text-[#5a4a44] p-2 min-w-[44px] min-h-[44px] flex items-center justify-center"
                >
                  {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
              {errors.password && (
                <p className="text-sm text-red-600 ml-2 mt-1">
                  {errors.password.message as string}
                </p>
              )}
            </div>

            <div>
              <div className="relative">
                <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-[#5a4a44] w-5 h-5" />
                <input
                  type={showConfirmPassword ? "text" : "password"}
                  placeholder={t("auth.confirmPassword")}
                  className="h-11 w-full rounded-xl border border-[#e8ded2] bg-white pl-12 pr-12 text-[15px] text-[#2c150c] focus:outline-none focus:border-[#5c1417] focus:ring-1 focus:ring-[#5c1417] transition-all"
                  {...register("confirmPassword")}
                />
                <button
                  type="button"
                  aria-label={
                    showConfirmPassword
                      ? "Hide confirm password"
                      : "Show confirm password"
                  }
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 text-[#5a4a44] p-2 min-w-[44px] min-h-[44px] flex items-center justify-center"
                >
                  {showConfirmPassword ? (
                    <EyeOff size={20} />
                  ) : (
                    <Eye size={20} />
                  )}
                </button>
              </div>
              {errors.confirmPassword && (
                <p className="text-sm text-red-600 ml-2 mt-1">
                  {errors.confirmPassword.message as string}
                </p>
              )}
            </div>
          </div>

          <label className="flex items-start gap-3 cursor-pointer text-[13px] text-[#5c4a42] font-medium">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-[#e8ded2] text-[#5c1417] focus:ring-[#5c1417]"
              {...register("agreed")}
            />
            <span className="leading-tight">
              {t("auth.agreePrefix")}{" "}
              <Link
                to="/terms"
                className="font-bold text-[#5c1417] hover:underline"
              >
                {t("auth.terms")}
              </Link>{" "}
              &{" "}
              <Link
                to="/privacy"
                className="font-bold text-[#5c1417] hover:underline"
              >
                {t("auth.privacy")}
              </Link>
            </span>
          </label>
          {errors.agreed && (
            <p className="text-sm text-red-600 ml-7 -mt-2">
              {errors.agreed.message as string}
            </p>
          )}

          {formError && (
            <p className="text-[15px] text-red-600 bg-red-50 p-2 rounded-lg text-center">
              {formError}
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting || googleLoading}
            className="w-full h-11 rounded-xl bg-[#5c1417] hover:bg-[#470f12] text-white font-semibold text-[17px] shadow-md transition-colors flex justify-center items-center"
          >
            {isSubmitting ? (
              <span className="animate-spin h-5 w-5 border-2 border-white/30 border-t-white rounded-full" />
            ) : (
              t("auth.createAccount")
            )}
          </button>

          <div className="relative flex items-center justify-center w-full my-1">
            <div className="w-full border-t border-[#e8ded2]" />
            <span className="absolute bg-[#f9f1e8] px-4 py-0.5 text-xs font-bold text-[#5a4a44] uppercase tracking-widest rounded-full">
              {t("auth.or")}
            </span>
          </div>

          <button
            type="button"
            onClick={handleGoogleSignUpClick}
            disabled={googleLoading || isSubmitting}
            className="w-full h-11 rounded-xl border border-[#e8ded2] bg-white hover:bg-stone-50 text-[#2c150c] font-semibold text-[15px] flex items-center justify-center gap-3 shadow-sm transition-all"
          >
            {googleLoading ? (
              <span className="animate-spin h-5 w-5 border-2 border-[#8c746a] border-t-[#2c150c] rounded-full" />
            ) : (
              <>
                <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#EA4335"
                    d="M5.266 9.765A7.077 7.077 0 0 1 12 4.909c1.69 0 3.218.6 4.418 1.582L19.91 3A11.966 11.966 0 0 0 12 0C7.03 0 2.805 3.033 1.056 7.378l4.21 2.387z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M16.04 15.345c-1.07.728-2.456 1.164-4.04 1.164a7.08 7.08 0 0 1-6.734-4.856l-4.21 2.388c2.4 4.745 7.35 8.018 13.04 8.018a11.83 11.83 0 0 0 8.082-3.155l-3.83-3.072c-.886.6-1.99.982-3.108.982z"
                  />
                  <path
                    fill="#4285F4"
                    d="M23.49 12.273c0-.818-.073-1.609-.208-2.373H12v4.545h6.455a5.54 5.54 0 0 1-2.409 3.636l3.83 3.072c2.236-2.063 3.614-5.109 3.614-8.88z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.955-1.073 7.94-2.918l-3.83-3.073c-1.077.727-2.463 1.163-4.11 1.163a7.08 7.08 0 0 1-6.734-4.856l-4.21 2.388C2.805 20.967 7.03 24 12 24z"
                  />
                </svg>
                {t("auth.googleSignUp")}
              </>
            )}
          </button>
        </form>

        <p className="mt-3 text-center text-[15px] text-[#6e584f] font-medium">
          {t("auth.alreadyHaveAccount")}{" "}
          <Link
            to="/login"
            className="font-bold text-[#5c1417] hover:underline"
          >
            {t("auth.signIn")}
          </Link>
        </p>
      </div>
    </DesktopAuthLayout>
  );
}
