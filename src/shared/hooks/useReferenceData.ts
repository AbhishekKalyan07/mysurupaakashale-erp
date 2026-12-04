import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { userRepository } from "@/shared/services/firestore/userRepository";
import { deliveryZoneRepository } from "@/shared/services/firestore/deliveryZoneRepository";
import { where, documentId } from "firebase/firestore";
import { formatAllottedId } from "@/shared/utils/displayId";
/**
 * A shared reference-data hook for fetching and mapping Zones, Partners, and Customers.
 * Highly reusable across Kitchen and Delivery modules to resolve IDs to display names.
 */
export function useReferenceData(
  customerIds: string[] = [],
  options?: { includePartners?: boolean },
) {
  const includePartners = options?.includePartners ?? true;
  // 1. Fetch Zones
  const zonesQuery = useQuery({
    queryKey: ["reference", "zones"],
    queryFn: () => deliveryZoneRepository.list(),
    staleTime: 10 * 60_000, // 10 minutes
  });

  const zoneMap = useMemo(() => {
    const map = new Map<string, string>();
    if (zonesQuery.data) {
      for (const z of zonesQuery.data) {
        map.set(z.id, z.name); // Resolve ID to Zone Name
      }
    }
    return map;
  }, [zonesQuery.data]);

  // 2. Fetch Delivery Partners
  const partnersQuery = useQuery({
    queryKey: ["reference", "delivery_partners"],
    queryFn: () =>
      userRepository.list(
        where("role", "==", "delivery_partner"),
        where("isActive", "==", true),
      ),
    enabled: includePartners,
    staleTime: 10 * 60_000,
  });

  const partnerMap = useMemo(() => {
    const map = new Map<string, string>();
    if (partnersQuery.data) {
      for (const p of partnersQuery.data) {
        map.set(
          p.id,
          p.fullName ||
            formatAllottedId(p.displayId, p.id, "delivery_partner"),
        );
      }
    }
    return map;
  }, [partnersQuery.data]);

  // 3. Fetch Customers (batch)
  const uniqueCustomerIds = useMemo(() => {
    return customerIds.length > 0
      ? [...new Set(customerIds)].filter(Boolean).sort()
      : [];
  }, [customerIds]);

  const customerQueries = useQuery({
    queryKey: ["reference", "customerProfiles", ...uniqueCustomerIds],
    queryFn: async () => {
      if (uniqueCustomerIds.length === 0) return {};

      const map: Record<string, string> = {};
      const chunkSize = 30;
      const chunks: string[][] = [];

      for (let i = 0; i < uniqueCustomerIds.length; i += chunkSize) {
        chunks.push(uniqueCustomerIds.slice(i, i + chunkSize));
      }

      await Promise.all(
        chunks.map(async (chunk) => {
          try {
            const profiles = await userRepository.list(
              where(documentId(), "in", chunk),
            );
            for (const profile of profiles) {
              map[profile.id] =
                profile.fullName ||
                formatAllottedId(profile.displayId, profile.id, "customer");
            }
          } catch (err) {
            console.error(
              "[useReferenceData] Failed to fetch customer profiles chunk",
              err,
            );
            throw err;
          }
        }),
      );

      // Fallback for missing/deleted profiles
      uniqueCustomerIds.forEach((uid) => {
        if (!map[uid]) {
          map[uid] = formatAllottedId(undefined, uid, "customer");
        }
      });

      return map;
    },
    enabled: uniqueCustomerIds.length > 0,
    staleTime: 5 * 60_000,
  });

  const customerMap = useMemo(() => {
    const map = new Map<string, string>();
    if (customerQueries.data) {
      for (const [uid, name] of Object.entries(customerQueries.data)) {
        map.set(uid, name);
      }
    }
    return map;
  }, [customerQueries.data]);

  return {
    zoneMap,
    partnerMap,
    customerMap,
    isReferenceLoading: zonesQuery.isLoading || partnersQuery.isLoading,
  };
}
