/**
 * Manifest-Based Tourist / Eco-Dive ID Status Resolution
 *
 * Registration alone never counts as an activated arrival:
 *  1. Suspended — staff-suspended account
 *  2. Expired   — eco_dive_ids.status === "expired" or lapsed renewal_date
 *  3. Active    — included in at least one dive manifesto (eco_dive_ids activation or manifest_divers)
 *  4. Ready     — profile complete (eco_dive_ids.status === "complete"), awaiting manifest check-in
 *  5. Inactive  — registered only (eco_dive_ids.status === "incomplete" or unset), not yet manifested
 */

export type TouristRegistryStatus =
  | "Active"
  | "Ready"
  | "Inactive"
  | "Expired"
  | "Suspended";

export interface ResolveTouristStatusInput {
  storedStatus?: string | null;
  renewalDate?: string | null;
  today?: string;
  ecoStatus?: string | null;
  activatedAt?: string | null;
  activatedByManifestId?: string | null;
  inManifest?: boolean;
}

export function resolveTouristStatus({
  storedStatus,
  renewalDate,
  today = new Date().toISOString().slice(0, 10),
  ecoStatus,
  activatedAt,
  activatedByManifestId,
  inManifest = false,
}: ResolveTouristStatusInput): TouristRegistryStatus {
  const stored = String(storedStatus || "").trim().toLowerCase();
  if (stored === "suspended") return "Suspended";

  const eco = String(ecoStatus || "").trim().toLowerCase();
  const isRenewalExpired =
    Boolean(renewalDate) && renewalDate !== "—" && renewalDate! < today;
  if (eco === "expired" || isRenewalExpired) return "Expired";

  const isManifestActivated =
    inManifest ||
    eco === "active" ||
    Boolean(activatedByManifestId) ||
    Boolean(activatedAt);
  if (isManifestActivated) return "Active";

  if (eco === "complete" || eco === "ready") return "Ready";

  return "Inactive";
}
