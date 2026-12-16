/**
 * Pure filtering, normalization, and submission-summary helpers for
 * Establishment & Tourism Reports (Comment 35).
 */

export const SUBMITTED_MANIFESTS_DISCLAIMER =
  "Figures reflect manifests submitted to SINSAY for the selected filters. Establishments with no submissions are not confirmed to have had no activity.";

export type ReportVerificationStatus = "All" | "Approved" | "Pending" | "Rejected";

export interface ReportManifestInput {
  id: string;
  operator: string;
  date: string;
  divers: number;
  status?: string;
  verified?: boolean;
  diveType?: string | null;
}

export interface ReportFilterOptions {
  establishment: string; // "All" or exact establishment/resort name
  status: ReportVerificationStatus;
  from: string; // YYYY-MM-DD (inclusive)
  to: string; // YYYY-MM-DD (inclusive)
}

/**
 * Normalizes dive-type spelling variants so identical dive types are never
 * split into separate rows (e.g., "Free Diving" -> "Freediving").
 */
export function normalizeDiveTypeLabel(raw: string | null | undefined): string {
  const cleaned = (raw || "").trim().replace(/\s+/g, " ");
  if (!cleaned) return "Unspecified";
  const lower = cleaned.toLowerCase();
  if (lower === "free diving" || lower === "free-diving" || lower === "freediving" || lower === "freediver") {
    return "Freediving";
  }
  if (lower === "scuba" || lower === "scuba diving" || lower === "scuba-diving") {
    return "Scuba Diving";
  }
  if (lower === "fun dive" || lower === "fun diving") {
    return "Fun Dive";
  }
  if (lower === "intro dive" || lower === "introductory dive" || lower === "discover scuba") {
    return "Intro Dive";
  }
  if (lower === "training" || lower === "dive training" || lower === "course") {
    return "Training";
  }
  return cleaned;
}

export function resolveReportManifestStatus(
  m: Pick<ReportManifestInput, "status" | "verified">
): "Approved" | "Pending" | "Rejected" {
  const s = String(m.status || "").trim().toLowerCase();
  if (s === "approved" || s === "verified") return "Approved";
  if (s === "rejected") return "Rejected";
  if (s === "pending") return "Pending";
  return m.verified === true ? "Approved" : "Pending";
}

/**
 * Filters manifests by establishment, verification status, and inclusive [from, to]
 * date window. Handles single-day, first-day, last-day, and multi-month spans.
 */
export function filterManifestsForReport<T extends ReportManifestInput>(
  manifests: T[],
  { establishment, status, from, to }: ReportFilterOptions
): T[] {
  const estNorm = (establishment || "All").trim().toLowerCase();
  const fromDate = (from || "").trim().slice(0, 10);
  const toDate = (to || "").trim().slice(0, 10);

  return manifests.filter((m) => {
    const mDate = (m.date || "").trim().slice(0, 10);
    if (!mDate || mDate === "—") return false;
    if (fromDate && mDate < fromDate) return false;
    if (toDate && mDate > toDate) return false;

    if (estNorm !== "all") {
      if ((m.operator || "").trim().toLowerCase() !== estNorm) return false;
    }

    if (status !== "All") {
      if (resolveReportManifestStatus(m) !== status) return false;
    }

    return true;
  });
}

export interface NormalizedDiveTypeRow {
  name: string;
  manifests: number;
  dives: number;
  percentage: number;
}

export function mergeNormalizedDiveTypes(
  rows: Array<{ name: string | null | undefined; manifests: number; dives: number }>
): NormalizedDiveTypeRow[] {
  const byName = new Map<string, { manifests: number; dives: number }>();
  for (const r of rows) {
    const key = normalizeDiveTypeLabel(r.name);
    const cur = byName.get(key);
    if (cur) {
      cur.manifests += Number(r.manifests) || 0;
      cur.dives += Number(r.dives) || 0;
    } else {
      byName.set(key, {
        manifests: Number(r.manifests) || 0,
        dives: Number(r.dives) || 0,
      });
    }
  }
  const totalDives = [...byName.values()].reduce((s, v) => s + v.dives, 0);
  return [...byName.entries()]
    .map(([name, v]) => ({
      name,
      manifests: v.manifests,
      dives: v.dives,
      percentage: totalDives > 0 ? Math.round((v.dives / totalDives) * 100) : 0,
    }))
    .sort((a, b) => b.dives - a.dives || b.manifests - a.manifests || a.name.localeCompare(b.name));
}

export interface EstablishmentSubmissionSummaryRow {
  name: string;
  submittedInRange: number;
  diversInRange: number;
  lastSubmissionDate: string | null;
}

/**
 * Computes submitted manifest count in [from, to] and the latest submission date
 * across all manifests for every known establishment.
 */
export function buildEstablishmentSubmissionSummary(
  establishmentNames: string[],
  manifests: ReportManifestInput[],
  { from, to }: { from: string; to: string }
): EstablishmentSubmissionSummaryRow[] {
  const fromDate = (from || "").trim().slice(0, 10);
  const toDate = (to || "").trim().slice(0, 10);

  const canonicalByKey = new Map<string, string>();
  for (const rawName of establishmentNames) {
    const trimmed = (rawName || "").trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!canonicalByKey.has(key)) canonicalByKey.set(key, trimmed);
  }
  for (const m of manifests) {
    const trimmed = (m.operator || "").trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!canonicalByKey.has(key)) canonicalByKey.set(key, trimmed);
  }

  const stats = new Map<
    string,
    { submittedInRange: number; diversInRange: number; lastSubmissionDate: string | null }
  >();
  for (const key of canonicalByKey.keys()) {
    stats.set(key, { submittedInRange: 0, diversInRange: 0, lastSubmissionDate: null });
  }

  for (const m of manifests) {
    const key = (m.operator || "").trim().toLowerCase();
    if (!key) continue;
    const entry = stats.get(key);
    if (!entry) continue;
    const mDate = (m.date || "").trim().slice(0, 10);
    if (mDate && mDate !== "—") {
      if (!entry.lastSubmissionDate || mDate > entry.lastSubmissionDate) {
        entry.lastSubmissionDate = mDate;
      }
      const inWindow =
        (!fromDate || mDate >= fromDate) && (!toDate || mDate <= toDate);
      if (inWindow) {
        entry.submittedInRange += 1;
        entry.diversInRange += Number(m.divers) || 0;
      }
    }
  }

  return [...canonicalByKey.entries()]
    .map(([key, name]) => ({
      name,
      ...(stats.get(key) ?? {
        submittedInRange: 0,
        diversInRange: 0,
        lastSubmissionDate: null,
      }),
    }))
    .sort((a, b) => {
      if (b.submittedInRange !== a.submittedInRange) {
        return b.submittedInRange - a.submittedInRange;
      }
      if (a.lastSubmissionDate && b.lastSubmissionDate) {
        return b.lastSubmissionDate.localeCompare(a.lastSubmissionDate);
      }
      if (a.lastSubmissionDate) return -1;
      if (b.lastSubmissionDate) return 1;
      return a.name.localeCompare(b.name);
    });
}
