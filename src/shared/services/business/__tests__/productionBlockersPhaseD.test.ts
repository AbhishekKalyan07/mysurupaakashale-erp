import { describe, expect, it } from "vitest";
import { ALLOWED_ORDER_TRANSITIONS } from "@/shared/services/firestore/orderRepository";
import { fromPaise, toPaise } from "@/shared/utils/currency";

describe("Phase D — Order Transition Matrix & Billing Guards", () => {
  it("allows valid forward lifecycle steps and reopened recovery path", () => {
    expect(ALLOWED_ORDER_TRANSITIONS.scheduled).toContain("preparing");
    expect(ALLOWED_ORDER_TRANSITIONS.preparing).toContain("packed");
    expect(ALLOWED_ORDER_TRANSITIONS.packed).toContain("ready_for_pickup");
    expect(ALLOWED_ORDER_TRANSITIONS.ready_for_pickup).toContain("picked_up");
    expect(ALLOWED_ORDER_TRANSITIONS.picked_up).toContain("out_for_delivery");
    expect(ALLOWED_ORDER_TRANSITIONS.out_for_delivery).toContain("delivered");
    expect(ALLOWED_ORDER_TRANSITIONS.failed_delivery).toContain("reopened");
    expect(ALLOWED_ORDER_TRANSITIONS.reopened).toContain("delivered");
  });

  it("blocks invalid jumps and terminal regressions without admin override", () => {
    expect(ALLOWED_ORDER_TRANSITIONS.scheduled).not.toContain("delivered");
    expect(ALLOWED_ORDER_TRANSITIONS.cancelled).not.toContain("delivered");
    expect(ALLOWED_ORDER_TRANSITIONS.cancelled).not.toContain("scheduled");
    expect(ALLOWED_ORDER_TRANSITIONS.delivered).not.toContain("scheduled");
    expect(ALLOWED_ORDER_TRANSITIONS.closed).toEqual([]);
  });

  it("computes multi-quantity cancellation deduction cleanly in paise", () => {
    const unitPrice = 65.5;
    const qty = 3;
    expect(fromPaise(toPaise(unitPrice) * qty)).toBe(196.5);
  });
});
