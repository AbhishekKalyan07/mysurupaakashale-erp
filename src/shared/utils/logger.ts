import * as Sentry from "@sentry/react";

type LogLevel = "debug" | "info" | "warn" | "error";

interface LogContext {
  userId?: string;
  role?: string;
  route?: string;
  [key: string]: any;
}

const isDev = import.meta.env.DEV;

function getBrowserInfo() {
  if (typeof window === "undefined") return "unknown";
  return navigator.userAgent;
}

const SENSITIVE_KEY_SUBSTRINGS = [
  "password",
  "token",
  "payment",
  "credit_card",
  "cvv",
  "secret",
  "email",
  "phone",
  "address",
  "fullname",
  "customername",
  "referencenumber",
  "upi",
  "bankaccount",
  "bankaccountnumber",
  "bankifsc",
  "bankname",
  "bankaccountholder",
];

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SENSITIVE_KEY_SUBSTRINGS.some((sensitive) => lower.includes(sensitive));
}

function sanitizeValue(value: any, seen: WeakSet<object>): any {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, seen));
  }

  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value)) {
    if (isSensitiveKey(k)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = sanitizeValue(v, seen);
    }
  }
  return out;
}

/**
 * Filter sensitive information and PII from logs before sending to Sentry or console.
 */
function sanitizeContext(context?: LogContext): LogContext | undefined {
  if (!context) return undefined;
  return sanitizeValue(context, new WeakSet()) as LogContext;
}

function sanitizeErrorForSentry(error: Error | string): Error | string {
  if (typeof error === "string") return error;
  const cleanError = new Error(error.message);
  cleanError.name = error.name;
  cleanError.stack = error.stack;
  return cleanError;
}

function formatLogMessage(
  level: LogLevel,
  message: string,
  context?: LogContext,
) {
  const timestamp = new Date().toISOString();
  return `[${timestamp}] [${level.toUpperCase()}] ${message} ${context ? JSON.stringify(context) : ""}`;
}

export const logger = {
  debug: (message: string, context?: LogContext) => {
    if (!isDev) return; // Debug logs only in development
    const sanitized = sanitizeContext(context);
    console.debug(formatLogMessage("debug", message, sanitized));
  },

  info: (message: string, context?: LogContext) => {
    const sanitized = sanitizeContext(context);
    console.info(formatLogMessage("info", message, sanitized));
    if (!isDev) {
      Sentry.addBreadcrumb({
        category: "log",
        message: message,
        level: "info",
        data: sanitized,
      });
    }
  },

  warn: (message: string, context?: LogContext) => {
    const sanitized = sanitizeContext(context);
    console.warn(formatLogMessage("warn", message, sanitized));
    if (!isDev) {
      Sentry.captureMessage(message, {
        level: "warning",
        extra: { ...sanitized, browser: getBrowserInfo() },
      });
    }
  },

  error: (error: Error | string, context?: LogContext) => {
    const sanitized = sanitizeContext(context);
    const message = typeof error === "string" ? error : error.message;

    // Suppress benign Firestore internal watch-stream fallback noise
    if (typeof message === "string" && /BloomFilter/i.test(message)) {
      return;
    }

    console.error(formatLogMessage("error", message, sanitized), error);

    if (!isDev) {
      // Ignore expected Firebase permission denied errors if needed
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in (error as any)
      ) {
        if ((error as any).code === "permission-denied") {
          // Do not send to Sentry to reduce noise
          return;
        }
      }

      Sentry.captureException(sanitizeErrorForSentry(error), {
        extra: { ...sanitized, browser: getBrowserInfo() },
      });
    }
  },

  setUser: (userId: string | null, role?: string) => {
    if (userId) {
      Sentry.setUser({ id: userId, role });
    } else {
      Sentry.setUser(null);
    }
  },
};
