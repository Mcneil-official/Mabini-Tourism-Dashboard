/**
 * Pure aggregation helpers for Comment 31 (Tourist Count Definitions).
 *
 * Strictly separates non-interchangeable tourism indicators:
 *  - Registered tourist accounts (tourists table count)
 *  - Activated Eco-Dive IDs (manifest-activated accounts only)
 *  - Unique registered divers (distinct identifiable tourists who dived; repeat dives do NOT duplicate)
 *  - Walk-in guest entries (manifest_divers with is_walk_in = true or no tourist/eco ID)
 *  - Total dive participants (every diver slot across all manifests)
 *  - Total dive activities (submitted dive manifests)
 */

export interface ManifestDiverEntry {
  manifest_id?: string | null;
  tourist_id?: string | null;
  eco_id?: string | null;
  is_walk_in?: boolean | null;
}

export interface ParticipationMetrics {
  uniqueRegisteredDivers: number;
  walkInGuestEntries: number;
  diveParticipants: number;
  diveActivities: number;
}

export function computeParticipationMetrics(
  manifestDivers: ManifestDiverEntry[],
  manifestIds?: string[]
): ParticipationMetrics {
  const uniqueRegisteredKeys = new Set<string>();
  const seenManifestIds = new Set<string>(
    (manifestIds ?? []).filter((id): id is string => Boolean(id))
  );
  let walkInGuestEntries = 0;

  for (const row of manifestDivers) {
    if (row.manifest_id) seenManifestIds.add(row.manifest_id);

    const touristKey = (row.tourist_id || "").trim();
    const ecoKey = (row.eco_id || "").trim().toLowerCase();
    const isWalkIn = row.is_walk_in === true || (!touristKey && !ecoKey);

    if (isWalkIn) {
      walkInGuestEntries += 1;
    } else {
      // Prefer tourist_id UUID as canonical identity; fall back to eco_id
      uniqueRegisteredKeys.add(touristKey ? `t:${touristKey}` : `e:${ecoKey}`);
    }
  }

  return {
    uniqueRegisteredDivers: uniqueRegisteredKeys.size,
    walkInGuestEntries,
    diveParticipants: manifestDivers.length,
    diveActivities: seenManifestIds.size,
  };
}
