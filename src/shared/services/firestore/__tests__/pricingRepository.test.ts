import { describe, it, expect, vi, beforeEach } from "vitest";
import { pricingRepository, PricingRepository } from "../pricingRepository";
import { pricingService } from "@/shared/services/business/pricingService";

describe("PricingRepository error propagation & status filtering", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    PricingRepository.setInMemoryCache([]);
  });

  it("propagates Firestore errors in create, update, and delete instead of swallowing them", async () => {
    vi.spyOn(pricingRepository, "validatePricingPeriod").mockResolvedValue(undefined);
    vi.spyOn(pricingRepository, "create").mockRejectedValueOnce(new Error("permission-denied"));

    await expect(
      pricingRepository.createPricingConfiguration({
        effectiveFrom: "2026-12-01",
        status: "scheduled",
        pricing: {
          standard: {
            meals: { breakfast: 60, lunch: 90, dinner: 90 },
            combos: { lunch_dinner: 170, all_three: 210 },
          },
        },
      } as any),
    ).rejects.toThrow("permission-denied");
    expect(PricingRepository.getInMemoryCache()).toHaveLength(0);

    PricingRepository.setInMemoryCache([
      {
        id: "cfg-1",
        effectiveFrom: "2026-12-01",
        status: "scheduled",
        pricing: { standard: { meals: { breakfast: 60, lunch: 90, dinner: 90 }, combos: { lunch_dinner: 170, all_three: 210 } } },
      } as any,
    ]);
    vi.spyOn(pricingRepository, "listAll").mockResolvedValue(PricingRepository.getInMemoryCache());
    vi.spyOn(pricingRepository, "update").mockRejectedValueOnce(new Error("update-failed"));

    await expect(
      pricingRepository.updatePricingConfiguration("cfg-1", { status: "active" }),
    ).rejects.toThrow("update-failed");

    vi.spyOn(pricingRepository, "delete").mockRejectedValueOnce(new Error("delete-failed"));
    await expect(
      pricingRepository.deletePricingConfiguration("cfg-1"),
    ).rejects.toThrow("delete-failed");
    expect(PricingRepository.getInMemoryCache()).toHaveLength(1);
  });

  it("ignores archived and draft configurations in getEffectiveForDate and resolveSyncBasePricing", async () => {
    const configs: any[] = [
      {
        id: "cfg-archived",
        effectiveFrom: "2026-10-01",
        status: "archived",
        pricing: { standard: { meals: { breakfast: 999, lunch: 999, dinner: 999 }, combos: { lunch_dinner: 999, all_three: 999 } } },
      },
      {
        id: "cfg-draft",
        effectiveFrom: "2026-10-01",
        status: "draft",
        pricing: { standard: { meals: { breakfast: 888, lunch: 888, dinner: 888 }, combos: { lunch_dinner: 888, all_three: 888 } } },
      },
      {
        id: "cfg-active",
        effectiveFrom: "2026-09-01",
        status: "active",
        pricing: { standard: { meals: { breakfast: 55, lunch: 95, dinner: 95 }, combos: { lunch_dinner: 180, all_three: 225 } } },
      },
    ];
    PricingRepository.setInMemoryCache(configs);
    vi.spyOn(pricingRepository, "listAll").mockResolvedValue(configs);

    const eff = await pricingRepository.getEffectiveForDate("2026-10-15");
    expect(eff?.id).toBe("cfg-active");

    const syncMatrix = pricingService.resolveSyncBasePricing("2026-10-15", "regular");
    expect(syncMatrix.lunch).toBe(95);
  });
});
