import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { escapeCsvCell, buildCsvContent } from "../src/lib/export-utils.ts";
import { detectDuplicateReceipts } from "../src/lib/receipt-duplicates.ts";
import { detectDuplicateManifests } from "../src/lib/manifest-duplicates.ts";
import { resolveTouristStatus } from "../src/lib/tourist-status.ts";
import {
  normalizeDiveTypeLabel,
  filterManifestsForReport,
  mergeNormalizedDiveTypes,
  buildEstablishmentSubmissionSummary,
} from "../src/lib/report-helpers.ts";
import { computeParticipationMetrics } from "../src/lib/tourist-counts.ts";

const rootDir = process.cwd();

test("Security: vercel.json must not have the XSS vulnerability bypass flag", () => {
  const vercelJsonPath = path.join(rootDir, "vercel.json");
  const content = fs.readFileSync(vercelJsonPath, "utf-8");
  assert.doesNotMatch(
    content,
    /DANGEROUSLY_DEPLOY_VULNERABLE_TANSTACK_START_XSS/,
    "vercel.json must not deploy with the vulnerable TanStack Start XSS flag"
  );
});

test("Security: public/sw.js must not cache authenticated HTML navigation responses", () => {
  const swPath = path.join(rootDir, "public", "sw.js");
  const content = fs.readFileSync(swPath, "utf-8");
  // Inspect only the navigate handler block
  const navigateStart = content.indexOf('request.mode === "navigate"');
  const navigateEnd = content.indexOf("// 3. Static assets");
  const navigateBlock = content.slice(navigateStart, navigateEnd);
  assert.doesNotMatch(
    navigateBlock,
    /cache\.put/,
    "Service worker must not persist HTML navigation responses into CacheStorage"
  );
});

test("Security: 063_secure_analytics_functions.sql enforces is_to_staff() on all endpoints", () => {
  const migrationPath = path.join(
    rootDir,
    "supabase",
    "migrations",
    "063_secure_analytics_functions.sql"
  );
  assert.ok(fs.existsSync(migrationPath), "Migration 063 must exist");
  const sql = fs.readFileSync(migrationPath, "utf-8");
  assert.match(
    sql,
    /revoke execute on function public\._to_establishment/i,
    "Must revoke direct execute on _to_establishment"
  );
  assert.match(
    sql,
    /revoke execute on function public\._to_operator/i,
    "Must revoke direct execute on _to_operator"
  );
  assert.match(
    sql,
    /revoke execute on function public\._to_overview/i,
    "Must revoke direct execute on _to_overview"
  );
  assert.match(
    sql,
    /if not public\.is_to_staff\(\) then/i,
    "Must enforce public.is_to_staff() check in function bodies"
  );
});

test("Data Integrity: useLiveList does not fall back to demo mock data on query errors", () => {
  const queriesPath = path.join(rootDir, "src", "lib", "queries.ts");
  const content = fs.readFileSync(queriesPath, "utf-8");
  assert.doesNotMatch(
    content,
    /const usingDemo = !isLive \|\| \(query\.isError && query\.data === undefined\);/,
    "Live mode must not mask query errors with fake demo rows"
  );
  assert.match(
    content,
    /const usingDemo = !isLive;/,
    "usingDemo must strictly be !isLive"
  );
});

test("Atomicity: createStaffAccount rolls back auth user creation if staff row insert fails", () => {
  const staffFnPath = path.join(rootDir, "src", "lib", "create-staff-fn.ts");
  const content = fs.readFileSync(staffFnPath, "utf-8");
  assert.match(
    content,
    /admin\.auth\.admin\.deleteUser\(created\.user\.id\)/,
    "Must roll back created auth user if to_staff insert fails"
  );
});

test("Atomicity: resetStaffPassword arms must_change_password before touching credentials", () => {
  const resetFnPath = path.join(rootDir, "src", "lib", "reset-staff-password-fn.ts");
  const content = fs.readFileSync(resetFnPath, "utf-8");
  const flagIdx = content.indexOf("Could not arm password change requirement");
  const updateIdx = content.indexOf("Could not set the new password");
  assert.ok(
    flagIdx !== -1 && updateIdx !== -1 && flagIdx < updateIdx,
    "must_change_password flag update must be armed before password is changed"
  );
});

test("Security: escapeCsvCell neutralizes spreadsheet formula injection (CWE-1236)", () => {
  // All OWASP formula-triggering prefixes must be neutralized with a leading single quote
  assert.equal(escapeCsvCell("=1+1"), "\"'=1+1\"");
  assert.equal(escapeCsvCell("=HYPERLINK(\"https://evil.test\",\"Click\")"), "\"'=HYPERLINK(\"\"https://evil.test\"\",\"\"Click\"\")\"");
  assert.equal(escapeCsvCell("+639171234567"), "\"'+639171234567\"");
  assert.equal(escapeCsvCell("-2+3"), "\"'-2+3\"");
  assert.equal(escapeCsvCell("@SUM(1+1)"), "\"'@SUM(1+1)\"");
  assert.equal(escapeCsvCell("\t=1+1"), "\"'\t=1+1\"");
  assert.equal(escapeCsvCell("\r=1+1"), "\"'\r=1+1\"");
  assert.equal(escapeCsvCell("  =1+1"), "\"'  =1+1\"");

  // Normal strings, quotes, nulls, and finite numbers remain intact
  assert.equal(escapeCsvCell("Juan Dela Cruz"), "\"Juan Dela Cruz\"");
  assert.equal(escapeCsvCell("Mabini, \"Anilao\""), "\"Mabini, \"\"Anilao\"\"\"");
  assert.equal(escapeCsvCell(null), "\"\"");
  assert.equal(escapeCsvCell(undefined), "\"\"");
  assert.equal(escapeCsvCell(5247), "\"5247\"");
  assert.equal(escapeCsvCell(-10), "\"-10\"");

  // Full CSV output starts with UTF-8 BOM and neutralizes both headers and rows
  const csv = buildCsvContent(["Name", "Remark"], [["=1+1", "Normal"]]);
  assert.equal(csv, "\uFEFF\"Name\",\"Remark\"\r\n\"'=1+1\",\"Normal\"");
});

test("Security: Payment QR & config editing is restricted to Super Admin only", () => {
  const divePassPath = path.join(rootDir, "src", "components", "sections", "DivePassPage.tsx");
  const uiContent = fs.readFileSync(divePassPath, "utf-8");
  const editorIdx = uiContent.indexOf("export function PaymentConfigEditor()");
  assert.ok(editorIdx !== -1, "PaymentConfigEditor must exist");
  const editorBlock = uiContent.slice(editorIdx);
  assert.match(
    editorBlock,
    /if\s*\(\s*!canAdmin\s*\)\s*return\s+null;/,
    "PaymentConfigEditor must only render for Super Admin (canAdmin)"
  );
  assert.doesNotMatch(
    editorBlock,
    /canAct/,
    "PaymentConfigEditor must not grant access via canAct (regular staff)"
  );

  const migrationPath = path.join(
    rootDir,
    "supabase",
    "migrations",
    "065_restrict_payment_config_superadmin.sql"
  );
  assert.ok(fs.existsSync(migrationPath), "Migration 065 must exist");
  const sql = fs.readFileSync(migrationPath, "utf-8");
  assert.match(
    sql,
    /public\.is_to_superadmin\(\)/i,
    "Migration 065 must enforce public.is_to_superadmin()"
  );
  assert.doesNotMatch(
    sql,
    /is_to_staff\(\)/i,
    "Migration 065 must not allow is_to_staff() to write payment_config or payment-assets"
  );
});

test("Data Integrity: detectDuplicateReceipts flags duplicate reference numbers and receipt files", () => {
  const flags = detectDuplicateReceipts([
    {
      id: "R-1",
      operator: "Anilao Resort",
      ref: "GC-1234 5678",
      date: "2026-12-01",
      amount: "₱1,000",
      status: "Approved",
      receiptPath: "receipts/a.jpg",
    },
    {
      id: "R-2",
      operator: "Anilao Resort",
      ref: "gc12345678",
      date: "2026-12-02",
      amount: "₱1,000",
      status: "Pending",
      receiptPath: "receipts/b.jpg",
    },
    {
      id: "R-3",
      operator: "Other Resort",
      ref: "GC-99999999",
      date: "2026-12-02",
      amount: "₱500",
      status: "Pending",
      receiptPath: "receipts/a.jpg",
    },
    {
      id: "R-4",
      operator: "No Ref A",
      ref: "—",
      date: "2026-12-02",
      amount: "₱500",
      status: "Pending",
      receiptPath: null,
    },
    {
      id: "R-5",
      operator: "No Ref B",
      ref: "—",
      date: "2026-12-02",
      amount: "₱500",
      status: "Pending",
      receiptPath: null,
    },
  ]);

  // R-2 matches R-1 by normalized reference number (and R-1 is already Approved)
  const f2 = flags.get("R-2");
  assert.ok(f2, "R-2 must be flagged as duplicate");
  assert.equal(f2.isDuplicateRef, true);
  assert.equal(f2.isDuplicateFile, false);
  assert.equal(f2.hasApprovedMatch, true);
  assert.equal(f2.matches[0].id, "R-1");

  // R-3 matches R-1 by duplicate receiptPath even though ref differs
  const f3 = flags.get("R-3");
  assert.ok(f3, "R-3 must be flagged for duplicate receipt file");
  assert.equal(f3.isDuplicateRef, false);
  assert.equal(f3.isDuplicateFile, true);
  assert.equal(f3.hasApprovedMatch, true);

  // Placeholders like "—" must never be falsely flagged
  assert.equal(flags.has("R-4"), false);
  assert.equal(flags.has("R-5"), false);
});

test("Data Integrity: detectDuplicateManifests flags identical manifestos without false positives", () => {
  const flags = detectDuplicateManifests([
    {
      id: "MF-1",
      operator: "Anilao Dive Resort",
      site: "Twin Rocks",
      date: "2026-12-10",
      divers: 2,
      status: "Approved",
      boatName: "MV Coral",
      diveMode: "Boat Dive",
      diveType: "Scuba Diving",
      diverKeys: ["eco-2026-100004", "eco-2026-100005"],
    },
    {
      id: "MF-2",
      operator: " anilao dive resort ",
      site: "twin rocks",
      date: "2026-12-10",
      divers: 2,
      status: "Pending",
      boatName: "mv coral",
      diveMode: "boat dive",
      diveType: "scuba diving",
      // Same divers in reversed order — still identical!
      diverKeys: ["ECO-2026-100005", "ECO-2026-100004"],
    },
    {
      id: "MF-3",
      operator: "Anilao Dive Resort",
      site: "Twin Rocks",
      date: "2026-12-10",
      divers: 2,
      status: "Pending",
      boatName: "MV Coral",
      diveMode: "Boat Dive",
      diveType: "Scuba Diving",
      // Different divers on the same day/site — NOT a duplicate!
      diverKeys: ["eco-2026-100099", "eco-2026-100100"],
    },
  ]);

  const f2 = flags.get("MF-2");
  assert.ok(f2, "MF-2 must be flagged as identical to MF-1");
  assert.equal(f2.hasApprovedMatch, true);
  assert.equal(f2.matches.length, 1);
  assert.equal(f2.matches[0].id, "MF-1");

  // Legitimate second trip with different divers must NOT be flagged
  assert.equal(flags.has("MF-3"), false);
});

test("Data Integrity: resolveTouristStatus only marks tourists Active when manifested", () => {
  // Registration alone with incomplete profile -> Inactive
  assert.equal(
    resolveTouristStatus({ storedStatus: "Active", ecoStatus: "incomplete" }),
    "Inactive"
  );
  // Completed profile but not yet on any manifesto -> Ready (not Active!)
  assert.equal(
    resolveTouristStatus({ storedStatus: "Active", ecoStatus: "complete" }),
    "Ready"
  );
  // Included in manifesto via activated_by_manifest_id -> Active
  assert.equal(
    resolveTouristStatus({
      storedStatus: "Active",
      ecoStatus: "complete",
      activatedByManifestId: "mf-123",
    }),
    "Active"
  );
  // Included in manifesto via manifest_divers lookup -> Active
  assert.equal(
    resolveTouristStatus({
      storedStatus: "Active",
      ecoStatus: "incomplete",
      inManifest: true,
    }),
    "Active"
  );
  // Expired and Suspended take precedence
  assert.equal(
    resolveTouristStatus({
      storedStatus: "Active",
      ecoStatus: "expired",
      inManifest: true,
    }),
    "Expired"
  );
  assert.equal(
    resolveTouristStatus({
      storedStatus: "Suspended",
      ecoStatus: "active",
      inManifest: true,
    }),
    "Suspended"
  );
});

test("Data Integrity: report-helpers handles date boundaries, establishment/status filters, normalization, and submission summaries", () => {
  // 1. Dive type normalization merges "Free Diving" -> "Freediving"
  assert.equal(normalizeDiveTypeLabel("Free Diving"), "Freediving");
  assert.equal(normalizeDiveTypeLabel("freediving"), "Freediving");
  assert.equal(normalizeDiveTypeLabel("scuba"), "Scuba Diving");
  const merged = mergeNormalizedDiveTypes([
    { name: "Free Diving", manifests: 2, dives: 6 },
    { name: "Freediving", manifests: 1, dives: 4 },
    { name: "Scuba Diving", manifests: 3, dives: 10 },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((r) => r.name === "Freediving")?.dives, 10);
  assert.equal(merged.find((r) => r.name === "Freediving")?.percentage, 50);

  // 2. Inclusive date boundaries (first day, last day, single-day, empty range, multi-month)
  const sample = [
    { id: "M-1", operator: "Anilao Resort", date: "2026-11-01", divers: 4, status: "Approved", diveType: "Free Diving" },
    { id: "M-2", operator: "Anilao Resort", date: "2026-11-15", divers: 6, status: "Pending", diveType: "Scuba Diving" },
    { id: "M-3", operator: "Blue Dive Shop", date: "2026-12-01", divers: 3, status: "Rejected", diveType: "Freediving" },
  ];
  assert.equal(
    filterManifestsForReport(sample, { establishment: "All", status: "All", from: "2026-11-01", to: "2026-11-01" }).length,
    1
  );
  assert.equal(
    filterManifestsForReport(sample, { establishment: "All", status: "All", from: "2026-10-01", to: "2026-10-31" }).length,
    0
  );
  assert.equal(
    filterManifestsForReport(sample, { establishment: "All", status: "All", from: "2026-11-01", to: "2026-12-01" }).length,
    3
  );
  assert.equal(
    filterManifestsForReport(sample, { establishment: "Anilao Resort", status: "Approved", from: "2026-11-01", to: "2026-12-31" }).length,
    1
  );
  assert.equal(
    filterManifestsForReport(sample, { establishment: "Blue Dive Shop", status: "Rejected", from: "2026-11-01", to: "2026-12-31" }).length,
    1
  );

  // 3. Last Submission Date per Establishment summary
  const summary = buildEstablishmentSubmissionSummary(
    ["Anilao Resort", "Blue Dive Shop", "Silent Resort"],
    sample,
    { from: "2026-11-01", to: "2026-11-30" }
  );
  const anilao = summary.find((s) => s.name === "Anilao Resort");
  const silent = summary.find((s) => s.name === "Silent Resort");
  assert.equal(anilao?.submittedInRange, 2);
  assert.equal(anilao?.lastSubmissionDate, "2026-11-15");
  assert.equal(silent?.submittedInRange, 0);
  assert.equal(silent?.lastSubmissionDate, null);
});

test("Data Integrity: computeParticipationMetrics separates unique divers, walk-ins, participants, and activities", () => {
  const result = computeParticipationMetrics(
    [
      // Same registered tourist dives 3 times across 3 manifests
      { manifest_id: "mf-1", tourist_id: "t-1", eco_id: "ECO-2026-100005", is_walk_in: false },
      { manifest_id: "mf-2", tourist_id: "t-1", eco_id: "ECO-2026-100005", is_walk_in: false },
      { manifest_id: "mf-3", tourist_id: "t-1", eco_id: "ECO-2026-100005", is_walk_in: false },
      // Plus 2 walk-in guest entries
      { manifest_id: "mf-1", tourist_id: null, eco_id: null, is_walk_in: true },
      { manifest_id: "mf-2", tourist_id: null, eco_id: null, is_walk_in: true },
    ],
    ["mf-1", "mf-2", "mf-3"]
  );

  // Repeat dives increment participants & activities without duplicating unique registered divers
  assert.equal(result.uniqueRegisteredDivers, 1);
  assert.equal(result.walkInGuestEntries, 2);
  assert.equal(result.diveParticipants, 5);
  assert.equal(result.diveActivities, 3);
});
