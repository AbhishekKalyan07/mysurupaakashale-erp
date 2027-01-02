import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OfflineGuard } from "../OfflineState";

let mockOnline = true;
vi.mock("@/shared/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => mockOnline,
}));

describe("OfflineGuard", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    mockOnline = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
  });

  it("keeps children interactive and shows non-blocking banner when offline", () => {
    mockOnline = false;
    act(() => {
      root.render(
        <OfflineGuard>
          <button type="button">Mark Delivered</button>
        </OfflineGuard>,
      );
    });

    // Before debounce elapsed, banner is hidden
    expect(container.querySelector('[data-testid="offline-banner"]')).toBeNull();
    expect(container.textContent).toContain("Mark Delivered");

    act(() => {
      vi.advanceTimersByTime(1500);
    });

    const banner = container.querySelector('[data-testid="offline-banner"]');
    expect(banner).not.toBeNull();
    expect(banner?.getAttribute("role")).toBe("status");
    // No full-screen blocking overlay should be rendered
    expect(container.textContent).not.toContain("You're Offline");
    expect(container.textContent).toContain("Mark Delivered");
  });

  it("hides banner when online", () => {
    mockOnline = true;
    act(() => {
      root.render(
        <OfflineGuard>
          <div>Kitchen Board</div>
        </OfflineGuard>,
      );
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(container.querySelector('[data-testid="offline-banner"]')).toBeNull();
    expect(container.textContent).toContain("Kitchen Board");
  });
});
