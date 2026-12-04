import { describe, it, expect, vi, beforeEach } from "vitest";
import { deliveryZoneRepository, DEFAULT_DELIVERY_ZONES } from "../deliveryZoneRepository";
import * as firestore from "firebase/firestore";

describe("deliveryZoneRepository", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe("list", () => {
    it("returns zones from Firestore when collection is populated", async () => {
      vi.spyOn(firestore, "getDocs").mockResolvedValue({
        empty: false,
        docs: [
          {
            id: "custom-zone-1",
            data: () => ({
              id: "custom-zone-1",
              name: "Custom Zone",
              pincodes: ["570099"],
              kitchenId: "k-custom",
              isActive: true,
            }),
          },
        ],
      } as any);

      const res = await deliveryZoneRepository.list();
      expect(res.length).toBe(1);
      expect(res[0].id).toBe("custom-zone-1");
      expect(res[0].pincodes).toContain("570099");
    });

    it("falls back to DEFAULT_DELIVERY_ZONES when Firestore collection is empty", async () => {
      vi.spyOn(firestore, "getDocs").mockResolvedValue({
        empty: true,
        docs: [],
      } as any);

      const res = await deliveryZoneRepository.list();
      expect(res).toEqual(DEFAULT_DELIVERY_ZONES);
      expect(res.length).toBeGreaterThan(0);
      expect(res[0].pincodes).toContain("570001");
      expect(res[0].pincodes).toContain("570002");
    });

    it("falls back to DEFAULT_DELIVERY_ZONES when Firestore read throws an error", async () => {
      vi.spyOn(firestore, "getDocs").mockRejectedValue(new Error("Permission denied or missing collection"));

      const res = await deliveryZoneRepository.list();
      expect(res).toEqual(DEFAULT_DELIVERY_ZONES);
    });
  });

  describe("createZoneIfAbsent", () => {
    it("creates the zone atomically inside runTransaction when the ID does not exist", async () => {
      const txnGet = vi.fn().mockResolvedValue({ exists: () => false });
      const txnSet = vi.fn();
      vi.spyOn(firestore, "runTransaction").mockImplementation(
        async (_db, cb: any) => cb({ get: txnGet, set: txnSet }),
      );

      const zoneId = await deliveryZoneRepository.createZoneIfAbsent(
        {
          name: "North Mysuru",
          city: "Mysuru",
          pincodes: ["570001"],
          boundary: null,
          kitchenId: "KITCHEN_CENTRAL",
          isActive: true,
          createdAt: null as any,
        },
        " ZONE_NORTH ",
      );

      expect(zoneId).toBe("ZONE_NORTH");
      expect(txnGet).toHaveBeenCalledTimes(1);
      expect(txnSet).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          id: "ZONE_NORTH",
          name: "North Mysuru",
          pincodes: ["570001"],
        }),
      );
    });

    it("rejects without overwriting when the zone ID already exists in the transaction", async () => {
      const txnGet = vi.fn().mockResolvedValue({ exists: () => true });
      const txnSet = vi.fn();
      vi.spyOn(firestore, "runTransaction").mockImplementation(
        async (_db, cb: any) => cb({ get: txnGet, set: txnSet }),
      );

      await expect(
        deliveryZoneRepository.createZoneIfAbsent(
          {
            name: "Duplicate Zone",
            city: "Mysuru",
            pincodes: ["570001"],
            boundary: null,
            kitchenId: "KITCHEN_CENTRAL",
            isActive: true,
            createdAt: null as any,
          },
          "ZONE_01",
        ),
      ).rejects.toThrow('Zone ID "ZONE_01" already exists.');

      expect(txnSet).not.toHaveBeenCalled();
    });
  });
});
