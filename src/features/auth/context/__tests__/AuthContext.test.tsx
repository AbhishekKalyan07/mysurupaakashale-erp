import { createRoot } from "react-dom/client";
import { act } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AuthProvider } from "../AuthContext";
import { useAuth } from "../../hooks/useAuth";
import { userRepository } from "@/shared/services/firestore/userRepository";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// Mock dependencies
vi.mock("@/shared/lib/firebase", () => ({
  auth: {},
  clearFirestorePersistence: vi.fn(() => Promise.resolve()),
}));

vi.mock("firebase/auth", () => ({
  onAuthStateChanged: vi.fn(),
}));

vi.mock("@/shared/services/firestore/userRepository", () => ({
  userRepository: {
    subscribeToDoc: vi.fn(),
    generateNextDisplayId: vi.fn().mockResolvedValue("MP-A001"),
    update: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../../services/authService", () => ({
  signOutUser: vi.fn(() => Promise.resolve()),
  handleGoogleRedirectResult: vi.fn(() => Promise.resolve()),
  isAuthTransactionPending: vi.fn(() => false),
  subscribeAuthTransaction: vi.fn(() => vi.fn()),
}));

const { onAuthStateChanged } = await import("firebase/auth");

function TestComponent() {
  const { status, role, error } = useAuth();
  return (
    <div>
      <span id="status">{status}</span>
      <span id="role">{role || "none"}</span>
      <span id="error">{error || "none"}</span>
    </div>
  );
}

describe("AuthContext - Strict Firestore Resolution", () => {
  let authStateCallback: (user: any) => void;
  let firestoreCallback: (data: any) => void;
  let container: HTMLDivElement | null = null;
  let root: any = null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    localStorage.clear();
    vi.clearAllMocks();

    (onAuthStateChanged as any).mockImplementation((_auth: any, cb: any) => {
      authStateCallback = cb;
      return vi.fn(); // unsubscribe
    });

    (userRepository.subscribeToDoc as any).mockImplementation(
      (_uid: string, cb: any, _errCb: any) => {
        firestoreCallback = cb;
        return vi.fn(); // unsubscribe
      },
    );
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container?.remove();
    container = null;
    localStorage.clear();
  });

  function renderComponent() {
    act(() => {
      root.render(
        <AuthProvider>
          <TestComponent />
        </AuthProvider>,
      );
    });
  }

  function getStatus() {
    return container?.querySelector("#status")?.textContent;
  }

  function getRole() {
    return container?.querySelector("#role")?.textContent;
  }

  function getError() {
    return container?.querySelector("#error")?.textContent;
  }

  it("1. starts as loading and remains loading after auth state changes to user", () => {
    renderComponent();
    expect(getStatus()).toBe("loading");

    act(() => {
      authStateCallback({ uid: "user123", email: "test@test.com" });
    });

    expect(getStatus()).toBe("loading");
    expect(getRole()).toBe("none");
  });

  it("2. becomes unauthenticated immediately and clears cache if auth state is null", () => {
    localStorage.setItem("auth_cache_123", "val");
    localStorage.setItem("pwa_prompt", "val");

    renderComponent();

    act(() => {
      authStateCallback(null);
    });

    expect(getStatus()).toBe("unauthenticated");
    expect(getRole()).toBe("none");
    expect(localStorage.getItem("auth_cache_123")).toBeNull();
    expect(localStorage.getItem("pwa_prompt")).toBeNull();
  });

  it("3. resolves to authenticated and sets role once Firestore returns valid profile", () => {
    renderComponent();

    act(() => {
      authStateCallback({ uid: "user123", email: "test@test.com" });
    });

    expect(getStatus()).toBe("loading");

    act(() => {
      firestoreCallback({ role: "admin" });
    });

    expect(getStatus()).toBe("authenticated");
    expect(getRole()).toBe("admin");
  });

  it("4. persists role to localStorage once fetched", () => {
    renderComponent();

    act(() => {
      authStateCallback({ uid: "user123" });
    });

    act(() => {
      firestoreCallback({ role: "customer" });
    });

    expect(getStatus()).toBe("authenticated");
    expect(JSON.parse(localStorage.getItem("auth_cache_user123")!)).toEqual({
      uid: "user123",
      role: "customer",
    });
  });

  it("5. remains loading if Firestore profile is missing/null", () => {
    renderComponent();

    act(() => {
      authStateCallback({ uid: "user123" });
    });

    act(() => {
      firestoreCallback(null);
    });

    // Profile is missing, so it should stay loading until timeout or data creation
    expect(getStatus()).toBe("loading");
  });

  it("6. handles firestore subscription error", () => {
    let firestoreErrorCallback: any;
    (userRepository.subscribeToDoc as any).mockImplementation(
      (_uid: string, cb: any, errCb: any) => {
        firestoreCallback = cb;
        firestoreErrorCallback = errCb;
        return vi.fn();
      },
    );

    renderComponent();

    act(() => {
      authStateCallback({ uid: "user123" });
    });

    act(() => {
      if (firestoreErrorCallback)
        firestoreErrorCallback(new Error("test error"));
    });

    expect(getStatus()).toBe("unauthenticated");
  });

  it("7. handles timeout for profile load", async () => {
    vi.useFakeTimers();
    const { signOutUser } = await import("../../services/authService");
    (signOutUser as any).mockRejectedValueOnce(
      new Error("timeout signout error"),
    );

    renderComponent();

    act(() => {
      authStateCallback({ uid: "user123" });
    });

    await act(async () => {
      vi.advanceTimersByTime(21000);
    });

    expect(getStatus()).toBe("unauthenticated");
    vi.useRealTimers();
  });

  it("8. dispatches app-ready event after 5s when authenticated", async () => {
    vi.useFakeTimers();
    const dispatchSpy = vi.spyOn(window, "dispatchEvent");

    renderComponent();

    act(() => {
      authStateCallback({ uid: "user123" });
    });

    act(() => {
      firestoreCallback({ role: "customer" });
    });

    expect(getStatus()).toBe("authenticated");

    await act(async () => {
      vi.advanceTimersByTime(5000);
    });

    expect(dispatchSpy).toHaveBeenCalledWith(expect.any(Event));
    expect(dispatchSpy.mock.calls[0][0].type).toBe("app-ready");

    dispatchSpy.mockRestore();
    vi.useRealTimers();
  });

  it("9. handles deactivated user profile and preserves error on signout", async () => {
    renderComponent();

    act(() => {
      authStateCallback({ uid: "user123" });
    });

    act(() => {
      firestoreCallback({ role: "customer", isActive: false });
    });

    const { signOutUser } = await import("../../services/authService");
    expect(signOutUser).toHaveBeenCalled();

    act(() => {
      authStateCallback(null);
    });

    expect(getStatus()).toBe("unauthenticated");
    expect(getError()).toContain("Your account has been deactivated");
  });

  it("10. handles onAuthStateChanged error", () => {
    let authStateErrorCallback: any;
    (onAuthStateChanged as any).mockImplementation(
      (_auth: any, cb: any, errCb: any) => {
        authStateCallback = cb;
        authStateErrorCallback = errCb;
        return vi.fn();
      },
    );

    renderComponent();

    act(() => {
      if (authStateErrorCallback)
        authStateErrorCallback(new Error("test auth error"));
    });

    expect(getStatus()).toBe("unauthenticated");
  });

  it("11. throws if useAuth is used outside of AuthProvider", () => {
    let error: Error | undefined;

    function TestErrorComponent() {
      try {
        useAuth();
      } catch (e: any) {
        error = e;
      }
      return null;
    }

    act(() => {
      root.render(<TestErrorComponent />);
    });

    expect(error).toBeDefined();
    expect(error?.message).toBe(
      "useAuth() must be called within an <AuthProvider>.",
    );
  });

  it("12. hydrates role immediately from localStorage auth_cache on auth state change", () => {
    localStorage.setItem(
      "auth_cache_user999",
      JSON.stringify({ uid: "user999", role: "kitchen" }),
    );

    renderComponent();

    act(() => {
      authStateCallback({ uid: "user999" });
    });

    // Should immediately be authenticated with cached role without waiting for Firestore
    expect(getStatus()).toBe("authenticated");
    expect(getRole()).toBe("kitchen");
  });

  it("13. skips the 20s profile timeout signOutUser while on /signup (M7)", async () => {
    vi.useFakeTimers();
    const { signOutUser } = await import("../../services/authService");
    const originalPath = window.location.pathname;
    window.history.pushState({}, "", "/signup");

    try {
      renderComponent();

      act(() => {
        authStateCallback({ uid: "new-signup-user" });
      });

      act(() => {
        firestoreCallback(null);
      });

      await act(async () => {
        vi.advanceTimersByTime(25000);
      });

      expect(signOutUser).not.toHaveBeenCalled();
    } finally {
      window.history.pushState({}, "", originalPath || "/");
      vi.useRealTimers();
    }
  });

  it("14. subscribes to user profile only once per login even after role hydrates (Nit 9)", () => {
    renderComponent();

    act(() => {
      authStateCallback({ uid: "user123" });
    });

    expect(userRepository.subscribeToDoc).toHaveBeenCalledTimes(1);

    act(() => {
      firestoreCallback({ id: "user123", role: "customer", displayId: "MP-C001", isActive: true });
    });

    expect(getRole()).toBe("customer");
    expect(userRepository.subscribeToDoc).toHaveBeenCalledTimes(1);
  });

  it("15. preserves deactivated-user error across reload when clearFirestorePersistence terminates db (M7)", async () => {
    const { clearFirestorePersistence } = await import("@/shared/lib/firebase");
    vi.mocked(clearFirestorePersistence).mockResolvedValueOnce(true);
    sessionStorage.clear();

    const originalLocation = window.location;
    const reloadSpy = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, pathname: "/login", reload: reloadSpy },
    });

    try {
      renderComponent();

      act(() => {
        authStateCallback({ uid: "user-deactivated" });
      });

      act(() => {
        firestoreCallback({ role: "customer", isActive: false });
      });

      await act(async () => {
        authStateCallback(null);
      });

      expect(reloadSpy).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem("auth_preserved_error")).toContain(
        "Your account has been deactivated",
      );

      // Re-mount AuthProvider (simulating post-reload cold boot)
      act(() => {
        root.unmount();
        root = createRoot(container!);
        root.render(
          <AuthProvider>
            <TestComponent />
          </AuthProvider>,
        );
      });

      expect(getError()).toContain("Your account has been deactivated");
      expect(sessionStorage.getItem("auth_preserved_error")).toBeNull();
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
      sessionStorage.clear();
    }
  });

  it("16. retains sessionStorage restored error across initial signed-out auth callback", async () => {
    sessionStorage.setItem("auth_preserved_error", "Restored deactivated error");
    renderComponent();

    act(() => {
      authStateCallback(null);
    });

    expect(getError()).toBe("Restored deactivated error");
    sessionStorage.clear();
  });

  it("17. clears prior role and profile immediately when UID switches without cache hit", () => {
    renderComponent();

    act(() => {
      authStateCallback({ uid: "user-a" });
    });
    act(() => {
      firestoreCallback({ id: "user-a", role: "admin", isActive: true });
    });
    expect(getRole()).toBe("admin");
    expect(getStatus()).toBe("authenticated");

    act(() => {
      authStateCallback({ uid: "user-b" });
    });
    expect(getStatus()).toBe("loading");
    expect(getRole()).toBe("none");
  });

  it("18. popstate does not restart missing-profile timeout after profile has loaded", async () => {
    vi.useFakeTimers();
    const { signOutUser } = await import("../../services/authService");
    try {
      renderComponent();

      act(() => {
        authStateCallback({ uid: "user-loaded" });
      });
      act(() => {
        firestoreCallback({ id: "user-loaded", role: "customer", displayId: "MP-001", isActive: true });
      });

      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      await act(async () => {
        vi.advanceTimersByTime(25000);
      });

      expect(signOutUser).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
