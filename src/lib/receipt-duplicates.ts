/**
 * Duplicate Reference Number & Duplicate Receipt Detection
 * Flags operator payment submissions that share the same normalized reference
 * number (ignoring spaces, hyphens, and case) or the same uploaded receipt path.
 */

export interface ReceiptLike {
  id: string;
  operator: string;
  ref?: string | null;
  date: string;
  amount: string;
  status: string;
  receiptPath?: string | null;
}

export interface DuplicateReceiptMatch {
  id: string;
  operator: string;
  date: string;
  amount: string;
  status: string;
  matchedBy: "ref" | "file" | "both";
}

export interface DuplicateReceiptFlag {
  isDuplicateRef: boolean;
  isDuplicateFile: boolean;
  matches: DuplicateReceiptMatch[];
  hasApprovedMatch: boolean;
}

const IGNORED_REFS = new Set(["", "-", "—", "--", "n/a", "na", "none", "null"]);

export function normalizeReferenceNumber(ref: string | null | undefined): string {
  if (!ref) return "";
  const trimmed = ref.trim().toLowerCase();
  if (IGNORED_REFS.has(trimmed)) return "";
  const compact = trimmed.replace(/[\s-]+/g, "");
  if (!compact || IGNORED_REFS.has(compact)) return "";
  return compact;
}

export function detectDuplicateReceipts<T extends ReceiptLike>(
  items: T[]
): Map<string, DuplicateReceiptFlag> {
  const byRef = new Map<string, T[]>();
  const byFile = new Map<string, T[]>();

  for (const item of items) {
    const normRef = normalizeReferenceNumber(item.ref);
    if (normRef) {
      const list = byRef.get(normRef);
      if (list) list.push(item);
      else byRef.set(normRef, [item]);
    }
    const normFile = (item.receiptPath || "").trim().toLowerCase();
    if (normFile) {
      const list = byFile.get(normFile);
      if (list) list.push(item);
      else byFile.set(normFile, [item]);
    }
  }

  const flags = new Map<string, DuplicateReceiptFlag>();

  for (const item of items) {
    const normRef = normalizeReferenceNumber(item.ref);
    const normFile = (item.receiptPath || "").trim().toLowerCase();

    const refPeers = normRef
      ? (byRef.get(normRef) || []).filter((other) => other.id !== item.id)
      : [];
    const filePeers = normFile
      ? (byFile.get(normFile) || []).filter((other) => other.id !== item.id)
      : [];

    if (refPeers.length === 0 && filePeers.length === 0) continue;

    const matchById = new Map<string, DuplicateReceiptMatch>();
    for (const p of refPeers) {
      matchById.set(p.id, {
        id: p.id,
        operator: p.operator,
        date: p.date,
        amount: p.amount,
        status: p.status,
        matchedBy: "ref",
      });
    }
    for (const p of filePeers) {
      const existing = matchById.get(p.id);
      if (existing) {
        existing.matchedBy = "both";
      } else {
        matchById.set(p.id, {
          id: p.id,
          operator: p.operator,
          date: p.date,
          amount: p.amount,
          status: p.status,
          matchedBy: "file",
        });
      }
    }

    const matches = [...matchById.values()];
    const hasApprovedMatch = matches.some(
      (m) => m.status === "Approved" || m.status.toLowerCase() === "verified"
    );

    flags.set(item.id, {
      isDuplicateRef: refPeers.length > 0,
      isDuplicateFile: filePeers.length > 0,
      matches,
      hasApprovedMatch,
    });
  }

  return flags;
}
