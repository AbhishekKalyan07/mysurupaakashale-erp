import { StrictMode, createElement } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { GlobalErrorBoundary } from "./shared/components/feedback/GlobalErrorBoundary";
import "./index.css";
import { initAnalytics, initPerformance } from "./shared/lib/firebase";
import { registerSW } from "virtual:pwa-register";
import { cleanupLegacyServiceWorkers } from "./shared/lib/pwaUtils";
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  if (!navigator.onLine) {
    import("react-hot-toast")
      .then(({ default: toast }) => {
        toast.error("You are offline. Connect to the internet to open this page.", {
          id: "offline-preload-error",
          duration: 5000,
        });
      })
      .catch(() => {
        console.warn("[Vite] Chunk preload failed: offline");
      });
    return;
  }

  // When online, chunk failed to load because a new release changed chunk hashes.
  // Throttle reloads via sessionStorage to break out of stale cache loop without infinite cycling.
  const lastReload = sessionStorage.getItem("pwa_last_preload_reload");
  const now = Date.now();
  if (!lastReload || now - parseInt(lastReload, 10) > 10000) {
    sessionStorage.setItem("pwa_last_preload_reload", now.toString());
    const cleanupAndReload = async () => {
      try {
        await cleanupLegacyServiceWorkers();
        if ("serviceWorker" in navigator && navigator.serviceWorker.ready) {
          const reg = await navigator.serviceWorker.ready;
          await reg.update?.();
        }
      } catch {}
      window.location.reload();
    };
    cleanupAndReload();
  } else {
    import("react-hot-toast")
      .then(({ default: toast }) => {
        toast.error("A new update is available. Please refresh the page.", {
          id: "chunk-update-error",
          duration: 6000,
        });
      })
      .catch(() => {
        console.error("[Vite] Repeated chunk preload failure");
      });
  }
});

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root not found in index.html.");
}

function renderApplication() {
  createRoot(rootElement!).render(
    <StrictMode>
      <GlobalErrorBoundary>
        <App />
      </GlobalErrorBoundary>
    </StrictMode>,
  );
}

async function initSentryLazy() {
  if (!import.meta.env.VITE_SENTRY_DSN) return;
  try {
    const Sentry = await import("@sentry/react");
    const { useEffect } = await import("react");
    const {
      createRoutesFromChildren,
      matchRoutes,
      useLocation,
      useNavigationType,
    } = await import("react-router-dom");

    Sentry.init({
      dsn: import.meta.env.VITE_SENTRY_DSN,
      environment: import.meta.env.MODE,
      ignoreErrors: [
        // Firebase / IndexedDB internal noise
        /Connection is closing because of: Force close delete origin/i,
        /The transaction was aborted, so the request cannot be fulfilled/i,
        /IndexedDB persistence is only available on platforms that support LocalStorage/i,
        /QuotaExceededError/i,
        /IndexedDbTransactionError/i,
        /Cannot read properties of undefined \(reading 'startTime'\)/i,
        /Cannot read properties of undefined \(reading 'install'\)/i,
        // Firestore internal watch-stream fallback noise (benign SDK behavior)
        /BloomFilter/i,
        /BloomFilterError/i,
      ],
      beforeBreadcrumb(breadcrumb) {
        if (
          breadcrumb.category === "console" &&
          typeof breadcrumb.message === "string" &&
          /BloomFilter/i.test(breadcrumb.message)
        ) {
          return null;
        }
        return breadcrumb;
      },
      beforeSend(event, hint) {
        const error = hint?.originalException;
        const msg =
          typeof error === "string"
            ? error
            : (error as any)?.message || event.message || "";
        if (/BloomFilter/i.test(msg)) {
          return null;
        }
        return event;
      },
      integrations: [
        Sentry.reactRouterV6BrowserTracingIntegration({
          useEffect,
          useLocation,
          useNavigationType,
          createRoutesFromChildren,
          matchRoutes,
          enableInp: false, // Disables web-vitals INP tracking which causes startTime crashes on some browsers
        }),
        Sentry.replayIntegration({
          maskAllText: true,
          blockAllMedia: true,
        }),
      ],
      // Performance Monitoring
      tracesSampleRate: 0.1, // Reduced to 10% for performance
      // Session Replay
      replaysSessionSampleRate: 0.0, // Disabled standard session replays to save CPU/Battery
      replaysOnErrorSampleRate: 1.0, // Only record sessions when an error actually occurs
    });
  } catch (e) {
    console.warn("Sentry initialization failed (non-critical):", e);
  }
}

function queueNonCriticalInitialization() {
  let initTriggered = false;

  const triggerInit = () => {
    if (initTriggered) return;
    initTriggered = true;

    // Clean up event listeners to avoid memory leaks
    window.removeEventListener("app-ready", triggerInit);

    const init = async () => {
      // Initialize Sentry first among non-critical tasks so error monitoring
      // starts as soon as possible after first paint.
      await initSentryLazy();

      try {
        await initAnalytics();
        await initPerformance();
      } catch (e) {
        console.warn("Non-critical Firebase init failed:", e);
      }
    };

    // Use requestIdleCallback if available, otherwise a small setTimeout
    // This ensures that even when triggered, we don't interrupt active rendering
    if ("requestIdleCallback" in window) {
      requestIdleCallback(() => init());
    } else {
      setTimeout(init, 500);
    }
  };

  // 1. Authoritative trigger: when the initial page/dashboard actually mounts
  window.addEventListener("app-ready", triggerInit, { once: true });

  // 2. Absolute fallback timeout (guarantees telemetry initializes eventually)
  setTimeout(triggerInit, 15000);
}

function initServiceWorker() {
  try {
    // Narrowly scoped, idempotent cleanup of obsolete legacy service workers (e.g. /service-worker.js)
    cleanupLegacyServiceWorkers().catch((e) => {
      console.warn("[SW] Legacy service worker cleanup skipped:", e);
    });

    // When a newly installed Service Worker takes over an already-controlled tab
    // (via skipWaiting + clientsClaim), reload once so the in-memory JS heap
    // matches the updated precache assets and Firestore rules contract.
    if ("serviceWorker" in navigator) {
      const hadController = Boolean(navigator.serviceWorker.controller);
      let isRefreshing = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (hadController && !isRefreshing) {
          isRefreshing = true;
          window.location.reload();
        }
      });
    }

    let updateSW: (reloadPage?: boolean) => Promise<void>;
    updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        import("react-hot-toast")
          .then(({ default: toast }) => {
            const triggerUpdate = async () => {
              toast.dismiss("sw-update-available");
              try {
                if ("serviceWorker" in navigator) {
                  const reg = await navigator.serviceWorker.getRegistration();
                  reg?.waiting?.postMessage({ type: "SKIP_WAITING" });
                }
                await updateSW?.(true);
              } catch {
                window.location.reload();
              }
            };
            toast(
              (t) =>
                createElement(
                  "div",
                  { className: "flex items-center gap-3 text-xs font-medium" },
                  createElement("span", null, "A new version is ready."),
                  createElement(
                    "button",
                    {
                      type: "button",
                      onClick: () => {
                        void triggerUpdate();
                        toast.dismiss(t.id);
                      },
                      className:
                        "rounded-md bg-primary px-2.5 py-1 text-white font-semibold hover:bg-secondary cursor-pointer whitespace-nowrap",
                    },
                    "Reload",
                  ),
                ),
              {
                id: "sw-update-available",
                duration: Infinity,
              },
            );
          })
          .catch(() => {});
      },
      onRegisteredSW(_swUrl, r) {
        if (r) {
          // 1. Check for updates every hour in the background
          setInterval(
            () => {
              if (r.installing || !navigator.onLine) return;
              r.update().catch(() => {});
            },
            60 * 60 * 1000,
          );

          // 2. Check for updates when the app comes back to the foreground
          // This is CRITICAL for mobile installed PWAs where users just background the app
          document.addEventListener("visibilitychange", () => {
            if (
              document.visibilityState === "visible" &&
              navigator.onLine
            ) {
              r.update().catch(() => {});
            }
          });
        }
      },
      onRegisterError(error: unknown) {
        console.warn(
          "Service worker registration blocked by environment:",
          error,
        );
      },
    });
    Promise.resolve(updateSW).catch((e) => {
      console.warn("Service worker registration rejected:", e);
    });
  } catch (e) {
    console.warn("Failed to call registerSW:", e);
  }
}

// Enable non-blocking Google Fonts stylesheet without inline onload (CSP-safe)
const googleFontsLink = document.getElementById(
  "google-fonts-css",
) as HTMLLinkElement | null;
if (googleFontsLink) {
  googleFontsLink.media = "all";
}

// Render UI immediately
renderApplication();

// Defer Service Worker registration until after load so precaching never contends with Auth/Firestore boot
if (document.readyState === "complete") {
  initServiceWorker();
} else {
  window.addEventListener("load", () => initServiceWorker(), { once: true });
}

// Initialize telemetry in the background
queueNonCriticalInitialization();
