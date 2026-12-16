/**
 * Identical (Duplicate) Dive Manifesto Detection
 * Flags manifestos that match on operator, date, dive site, boat/mode/type,
 * diver count, and sorted diver roster so legitimate separate trips with
 * different divers are never falsely flagged.
 */

export interface ManifestLike {
  id: string;
  operator: string;
  site: string;
  date: string;
  divers: number;
  status?: string;
  verified?: boolean;
  boatName?: string | null;
  diveMode?: string | null;
  diveType?: string | null;
  diverKeys?: string[] | null;
}

export interface DuplicateManifestMatch {
  id: string;
  operator: string;
  site: string;
  date: string;
  divers: number;
  status: string;
}

export interface DuplicateManifestFlag {
  matches: DuplicateManifestMatch[];
  hasApprovedMatch: boolean;
}

const norm = (v: string | null | undefined): string =>
  (v || "").trim().toLowerCase().replace(/\s+/g, " ");

export function buildManifestFingerprint(m: ManifestLike): string {
  const operator = norm(m.operator);
  const site = norm(m.site);
  const date = (m.date || "").trim().slice(0, 10);
  if (!operator || !site || !date) return "";

  const boat = norm(m.boatName);
  const mode = norm(m.diveMode);
  const type = norm(m.diveType);
  const divers = Number(m.divers) || 0;
  const roster = Array.isArray(m.diverKeys)
    ? [...m.diverKeys].map(norm).filter(Boolean).sort().join(",")
    : "";

  return [operator, date, site, boat, mode, type, String(divers), roster].join("|");
}

function resolveStatus(m: ManifestLike): string {
  if (m.status) return m.status;
  return m.verified ? "Approved" : "Pending";
}

export function detectDuplicateManifests<T extends ManifestLike>(
  items: T[]
): Map<string, DuplicateManifestFlag> {
  const byFingerprint = new Map<string, T[]>();

  for (const item of items) {
    const fp = buildManifestFingerprint(item);
    if (!fp) continue;
    const list = byFingerprint.get(fp);
    if (list) list.push(item);
    else byFingerprint.set(fp, [item]);
  }

  const flags = new Map<string, DuplicateManifestFlag>();

  for (const item of items) {
    const fp = buildManifestFingerprint(item);
    if (!fp) continue;
    const peers = (byFingerprint.get(fp) || []).filter((other) => other.id !== item.id);
    if (peers.length === 0) continue;

    const matches: DuplicateManifestMatch[] = peers.map((p) => ({
      id: p.id,
      operator: p.operator,
      site: p.site,
      date: p.date,
      divers: p.divers,
      status: resolveStatus(p),
    }));

    const hasApprovedMatch = matches.some(
      (m) => m.status === "Approved" || m.status.toLowerCase() === "verified"
    );

    flags.set(item.id, {
      matches,
      hasApprovedMatch,
    });
  }

  return flags;
}
