import { db } from "@/shared/lib/firebase";
import { BaseRepository, createConverter } from "./BaseRepository";
import type { DeliveryZone } from "@/shared/types";
import { doc, runTransaction, type QueryConstraint } from "firebase/firestore";

import { MYSURU_CITY_PINCODES } from "@/shared/types/delivery.types";

export const DEFAULT_DELIVERY_ZONES: DeliveryZone[] = [
  {
    id: "zone-1",
    name: "Mysuru City Delivery Zone",
    city: "Mysuru",
    pincodes: [...MYSURU_CITY_PINCODES],
    boundary: null,
    kitchenId: "kitchen-1",
    isActive: true,
    createdAt: null as any,
  },
];

class DeliveryZoneRepository extends BaseRepository<DeliveryZone> {
  constructor() {
    super(db, "deliveryZones", createConverter<DeliveryZone>());
  }

  override async list(...constraints: QueryConstraint[]): Promise<DeliveryZone[]> {
    try {
      const zones = await super.list(...constraints);
      if (zones && zones.length > 0) {
        return zones;
      }
    } catch {
      // Fallback if collection is uninitialized or unseeded
    }
    return DEFAULT_DELIVERY_ZONES;
  }

  async createZoneIfAbsent(
    data: Omit<DeliveryZone, "id">,
    id: string,
  ): Promise<string> {
    const trimmedId = id.trim();
    if (!trimmedId) {
      throw new Error("Zone ID is required.");
    }
    const zoneRef = doc(this.collectionRef, trimmedId);
    await runTransaction(db, async (txn) => {
      const existingSnap = await txn.get(zoneRef);
      if (existingSnap.exists()) {
        throw new Error(`Zone ID "${trimmedId}" already exists.`);
      }
      txn.set(zoneRef, { ...data, id: trimmedId } as DeliveryZone);
    });
    return trimmedId;
  }
}

export const deliveryZoneRepository = new DeliveryZoneRepository();
