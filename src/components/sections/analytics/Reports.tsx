import { useState, useEffect, useMemo } from "react";
import {
  FileBarChart,
  Loader2,
  FileDown,
  Printer,
  Info,
  Building2,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import { toast } from "sonner";
import { SectionCard, chartAxisProps, chartTooltipStyle } from "@/components/shared";
import { isEmptyChartData, ChartEmptyState } from "@/components/ChartEmptyState";
import { MetricsError } from "@/components/AnalyticsState";
import { pushAuditLog } from "@/lib/audit";
import { type DateRange, resolveDateRange, todayInManila, clampDateToToday } from "@/lib/period";
import {
  useLiveMode,
  useManifestsLive,
  useEstablishmentsLive,
  useReceiptsLive,
} from "@/lib/queries";
import { useMetrics, aggregateDaily } from "@/lib/metrics";
import { monthlyTrends, ALL_OPERATOR_NAMES } from "@/lib/mock-data";
import { downloadCsv, formatPhp } from "@/lib/export-utils";
import { openPrintDocument } from "@/lib/print-template";
import {
  SUBMITTED_MANIFESTS_DISCLAIMER,
  filterManifestsForReport,
  mergeNormalizedDiveTypes,
  buildEstablishmentSubmissionSummary,
  type ReportVerificationStatus,
} from "@/lib/report-helpers";

const TYPE_COLORS = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
  "var(--color-chart-6)",
];

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function Reports({ range: globalRange }: { range: DateRange }) {
  const [range, setRange] = useState("monthly");
  const [dateFrom, setDateFrom] = useState(globalRange.from);
  const [dateTo, setDateTo] = useState(globalRange.to);
  const [establishmentFilter, setEstablishmentFilter] = useState<string>("All");
  const [statusFilter, setStatusFilter] = useState<ReportVerificationStatus>("All");
  const [docFormat, setDocFormat] = useState("A4");
  const [generating, setGenerating] = useState(false);
  type ReportRow = {
    period: string;
    tourists: number;
    operators: number;
    manifestos: number;
    dives: number;
    revenue: number;
  };
  const [reportData, setReportData] = useState<ReportRow[] | null>(null);
  type DiveTypeReportRow = {
    name: string;
    manifests: number;
    dives: number;
    percentage: number;
  };
  const [reportDiveTypes, setReportDiveTypes] = useState<DiveTypeReportRow[] | null>(null);

  const isLive = useLiveMode();
  const liveManifests = useManifestsLive();
  const liveEstablishments = useEstablishmentsLive();
  const liveReceipts = useReceiptsLive();

  useEffect(() => {
    setDateFrom(globalRange.from);
    setDateTo(globalRange.to);
    setReportData(null);
    setReportDiveTypes(null);
  }, [globalRange.from, globalRange.to]);

  const reportRange = useMemo(
    () => resolveDateRange("custom", dateFrom, dateTo),
    [dateFrom, dateTo],
  );

  const metrics = useMetrics("report", reportRange);
  const m = metrics.data;

  const isFilteredByEstOrStatus =
    establishmentFilter !== "All" || statusFilter !== "All";

  const establishmentOptions = useMemo(() => {
    if (!isLive) return [...ALL_OPERATOR_NAMES].sort();
    const names = new Set<string>();
    for (const e of liveEstablishments.data ?? []) {
      if (e.name?.trim()) names.add(e.name.trim());
    }
    for (const mf of liveManifests.data ?? []) {
      if (mf.operator?.trim()) names.add(mf.operator.trim());
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [isLive, liveEstablishments.data, liveManifests.data]);

  const filteredLiveManifests = useMemo(
    () =>
      filterManifestsForReport(liveManifests.data ?? [], {
        establishment: establishmentFilter,
        status: statusFilter,
        from: dateFrom,
        to: dateTo,
      }),
    [liveManifests.data, establishmentFilter, statusFilter, dateFrom, dateTo],
  );

  const establishmentSubmissionSummary = useMemo(() => {
    if (!isLive) return [];
    const knownNames = (liveEstablishments.data ?? []).map((e) => e.name);
    return buildEstablishmentSubmissionSummary(
      knownNames,
      liveManifests.data ?? [],
      { from: dateFrom, to: dateTo },
    );
  }, [isLive, liveEstablishments.data, liveManifests.data, dateFrom, dateTo]);

  const statusScopeLabel =
    statusFilter === "All"
      ? "All submitted manifests (Approved, Pending, Rejected)"
      : statusFilter === "Approved"
        ? "Verified (Approved) manifests only"
        : `${statusFilter} manifests only`;

  const establishmentScopeLabel =
    establishmentFilter === "All" ? "All Establishments" : establishmentFilter;

  const totalGeneratedManifests = useMemo(
    () => (reportData ?? []).reduce((sum, r) => sum + r.manifestos, 0),
    [reportData],
  );

  const filteredTrends = useMemo(() => {
    if (isLive && isFilteredByEstOrStatus) {
      return aggregateDaily(
        reportRange,
        filteredLiveManifests,
        (row) => row.date,
        () => ({ dives: 0 }),
        (acc, row) => {
          acc.dives += row.divers;
        },
      ).map((bucket) => ({ m: bucket.label, dives: bucket.dives }));
    }
    if (m) {
      return aggregateDaily(
        reportRange,
        m.daily,
        (row) => row.date,
        () => ({ dives: 0 }),
        (acc, row) => {
          acc.dives += row.divers;
        },
      ).map((bucket) => ({ m: bucket.label, dives: bucket.dives }));
    }
    if (isLive) return [];
    return aggregateDaily(
      reportRange,
      monthlyTrends.map((t, i) => ({
        date: `2026-${String(i + 1).padStart(2, "0")}-15`,
        divers: t.dives,
      })),
      (row) => row.date,
      () => ({ dives: 0 }),
      (acc, row) => {
        acc.dives += row.divers;
      },
    ).map((bucket) => ({ m: bucket.label, dives: bucket.dives }));
  }, [m, isLive, isFilteredByEstOrStatus, filteredLiveManifests, reportRange]);

  const diveTypeChartData = useMemo(() => {
    if (isLive && isFilteredByEstOrStatus) {
      const merged = mergeNormalizedDiveTypes(
        filteredLiveManifests.map((mf) => ({
          name: mf.diveType,
          manifests: 1,
          dives: mf.divers,
        })),
      );
      return merged.map((row) => ({
        name: row.name,
        dives: row.dives,
        manifests: row.manifests,
        value: row.percentage,
      }));
    }
    if (m?.diveTypes && m.diveTypes.length > 0) {
      const merged = mergeNormalizedDiveTypes(
        m.diveTypes.map((row) => ({
          name: row.name,
          manifests: row.manifests,
          dives: row.count,
        })),
      );
      return merged.map((row) => ({
        name: row.name,
        dives: row.dives,
        manifests: row.manifests,
        value: row.percentage,
      }));
    }
    if (isLive) return [];
    return [
      { name: "Scuba Diving", dives: 638, manifests: 160, value: 38 },
      { name: "Fun Dive", dives: 403, manifests: 101, value: 24 },
      { name: "Training", dives: 235, manifests: 59, value: 14 },
      { name: "Intro Dive", dives: 235, manifests: 59, value: 14 },
      { name: "Freediving", dives: 169, manifests: 41, value: 10 },
    ];
  }, [m, isLive, isFilteredByEstOrStatus, filteredLiveManifests]);

  const applyPreset = (preset: "30d" | "thisMonth" | "lastMonth" | "ytd") => {
    const now = new Date();
    const y = now.getFullYear();
    const mIdx = now.getMonth();
    const pad = (n: number) => String(n).padStart(2, "0");

    if (preset === "30d") {
      const past = new Date(Date.now() - 30 * 86400000);
      setDateFrom(past.toISOString().slice(0, 10));
      setDateTo(now.toISOString().slice(0, 10));
    } else if (preset === "thisMonth") {
      setDateFrom(`${y}-${pad(mIdx + 1)}-01`);
      setDateTo(now.toISOString().slice(0, 10));
    } else if (preset === "lastMonth") {
      const prevM = mIdx === 0 ? 11 : mIdx - 1;
      const prevY = mIdx === 0 ? y - 1 : y;
      const lastDay = new Date(prevY, prevM + 1, 0).getDate();
      setDateFrom(`${prevY}-${pad(prevM + 1)}-01`);
      setDateTo(`${prevY}-${pad(prevM + 1)}-${pad(lastDay)}`);
    } else if (preset === "ytd") {
      setDateFrom(`${y}-01-01`);
      setDateTo(now.toISOString().slice(0, 10));
    }
    setReportData(null);
    setReportDiveTypes(null);
  };

  const generateReport = () => {
    setGenerating(true);
    if (isLive) {
      if (isFilteredByEstOrStatus) {
        if (liveManifests.isPending) {
          setGenerating(false);
          toast.error("Manifest records are still loading");
          return;
        }
        const estNorm = establishmentFilter.trim().toLowerCase();
        const matchingReceipts = (liveReceipts.data ?? []).filter((r) => {
          if (r.status !== "Approved") return false;
          if (dateFrom && r.date < dateFrom) return false;
          if (dateTo && r.date > dateTo) return false;
          if (estNorm !== "all" && r.operator.trim().toLowerCase() !== estNorm) {
            return false;
          }
          return true;
        });
        const revByBucket = new Map(
          aggregateDaily(
            reportRange,
            matchingReceipts,
            (r) => r.date,
            () => ({ revenue: 0 }),
            (acc, r) => {
              acc.revenue += r.amountNum || 0;
            },
          ).map((b) => [b.start, b.revenue] as const),
        );

        const rows = aggregateDaily(
          reportRange,
          filteredLiveManifests,
          (row) => row.date,
          () => ({
            operators: new Set<string>(),
            manifestos: 0,
            dives: 0,
          }),
          (acc, row) => {
            if (row.operator) acc.operators.add(row.operator.trim().toLowerCase());
            acc.manifestos += 1;
            acc.dives += row.divers;
          },
        ).map((bucket) => ({
          period: bucket.label,
          tourists: bucket.dives,
          operators: bucket.operators.size,
          manifestos: bucket.manifestos,
          dives: bucket.dives,
          revenue: revByBucket.get(bucket.start) ?? 0,
        }));

        const mergedTypes = mergeNormalizedDiveTypes(
          filteredLiveManifests.map((mf) => ({
            name: mf.diveType,
            manifests: 1,
            dives: mf.divers,
          })),
        );

        setReportData(rows);
        setReportDiveTypes(mergedTypes);
        setGenerating(false);
        pushAuditLog(
          `Generated ${range} report (${establishmentScopeLabel}, ${statusFilter}) for ${dateFrom} to ${dateTo}`,
        );
        toast.success(`${range} report generated`, {
          description:
            filteredLiveManifests.length === 0
              ? "No submitted manifests for the selected filters."
              : `${filteredLiveManifests.length} submitted manifesto${filteredLiveManifests.length !== 1 ? "s" : ""} across ${rows.length} periods.`,
        });
        return;
      }

      if (!m) {
        setGenerating(false);
        toast.error("Report metrics are still loading");
        return;
      }
      const rows = aggregateDaily(
        reportRange,
        m.daily,
        (row) => row.date,
        () => ({ tourists: 0, operators: 0, manifestos: 0, dives: 0, revenue: 0 }),
        (acc, row) => {
          acc.tourists += row.tourists;
          acc.operators += row.operators;
          acc.manifestos += row.manifestos;
          acc.dives += row.divers;
          acc.revenue += row.revenue;
        },
      ).map((bucket) => ({
        period: bucket.label,
        tourists: bucket.tourists,
        operators: bucket.operators,
        manifestos: bucket.manifestos,
        dives: bucket.dives,
        revenue: bucket.revenue,
      }));
      setReportData(rows);
      // Never inject synthetic demo ratios on live ranges with no submitted manifests
      if (m?.diveTypes && m.diveTypes.length > 0) {
        const mergedTypes = mergeNormalizedDiveTypes(
          m.diveTypes.map((t) => ({
            name: t.name,
            manifests: t.manifests,
            dives: t.count,
          })),
        );
        setReportDiveTypes(mergedTypes);
      } else {
        setReportDiveTypes([]);
      }
      setGenerating(false);
      pushAuditLog(`Generated ${range} report for ${dateFrom} to ${dateTo}`);
      toast.success(`${range} report generated`, {
        description: `${rows.length} periods included.`,
      });
      return;
    }

    const demoRows: Record<string, ReportRow[]> = {
      daily: [
        { period: "Jul 25", tourists: 42, operators: 8, manifestos: 18, dives: 64, revenue: 126400 },
        { period: "Jul 24", tourists: 38, operators: 7, manifestos: 15, dives: 56, revenue: 112200 },
        { period: "Jul 23", tourists: 35, operators: 9, manifestos: 20, dives: 72, revenue: 138800 },
      ],
      weekly: [
        { period: "Week 30", tourists: 280, operators: 12, manifestos: 95, dives: 380, revenue: 892000 },
        { period: "Week 29", tourists: 245, operators: 11, manifestos: 82, dives: 328, revenue: 765000 },
        { period: "Week 28", tourists: 310, operators: 14, manifestos: 104, dives: 416, revenue: 948000 },
      ],
      monthly: [
        { period: "Jul 2026", tourists: 1240, operators: 18, manifestos: 420, dives: 1680, revenue: 3842000 },
        { period: "Jun 2026", tourists: 1180, operators: 17, manifestos: 398, dives: 1592, revenue: 3610000 },
        { period: "May 2026", tourists: 1050, operators: 16, manifestos: 360, dives: 1440, revenue: 3280000 },
      ],
    };
    const data = demoRows[range] ?? demoRows.monthly;
    setReportData(data);
    const totalDives = data.reduce((s, r) => s + r.dives, 0);
    const totalManifests = data.reduce((s, r) => s + r.manifestos, 0);
    const demoTypes: DiveTypeReportRow[] = [
      { name: "Scuba Diving", manifests: Math.max(1, Math.round(totalManifests * 0.38)), dives: Math.round(totalDives * 0.38), percentage: 38 },
      { name: "Fun Dive", manifests: Math.max(1, Math.round(totalManifests * 0.24)), dives: Math.round(totalDives * 0.24), percentage: 24 },
      { name: "Training", manifests: Math.max(1, Math.round(totalManifests * 0.14)), dives: Math.round(totalDives * 0.14), percentage: 14 },
      { name: "Intro Dive", manifests: Math.max(1, Math.round(totalManifests * 0.14)), dives: Math.round(totalDives * 0.14), percentage: 14 },
      { name: "Freediving", manifests: Math.max(1, Math.round(totalManifests * 0.10)), dives: Math.round(totalDives * 0.10), percentage: 10 },
    ];
    setReportDiveTypes(demoTypes);
    setGenerating(false);
    pushAuditLog(`Generated sample ${range} report`);
    toast.success(`${range} sample report generated`, {
      description: "Connect Supabase for live report data.",
    });
  };

  const exportCsv = () => {
    if (!reportData || reportData.length === 0) {
      return toast.error("Generate a report first");
    }
    const headers = [
      "Period",
      isFilteredByEstOrStatus ? "Divers Logged" : "Tourists",
      "Active Operators",
      "Submitted Manifestos",
      "Dives",
      "Revenue (PHP)",
    ];
    const rows: (string | number)[][] = [
      ["Establishment", establishmentScopeLabel, "Date Range", `${dateFrom || "Start"} to ${dateTo || "Present"}`, "Verification Status", statusFilter],
      ["Counts Include", statusScopeLabel, "Disclaimer", SUBMITTED_MANIFESTS_DISCLAIMER, "", ""],
      ["", "", "", "", "", ""],
    ];
    if (totalGeneratedManifests === 0) {
      rows.push(["No submitted manifests for the selected filters.", 0, 0, 0, 0, 0]);
    } else {
      reportData.forEach((r) => {
        rows.push([r.period, r.tourists, r.operators, r.manifestos, r.dives, r.revenue]);
      });
    }
    if (reportDiveTypes && reportDiveTypes.length > 0) {
      rows.push(["", "", "", "", "", ""]);
      rows.push(["--- DIVE TYPE AGGREGATION ---", "", "", "", "", ""]);
      rows.push(["Dive Type", "Manifests Filed", "Total Divers", "Activity Share (%)", "", ""]);
      reportDiveTypes.forEach((dt) => {
        rows.push([dt.name, dt.manifests, dt.dives, `${dt.percentage}%`, "", ""]);
      });
    }
    downloadCsv(`mabini-tourism-report-${range}-${dateFrom || "all"}-to-${dateTo || "all"}`, headers, rows);
    pushAuditLog(`Exported ${range} report as CSV (${establishmentScopeLabel}, ${statusFilter})`);
    toast.success("CSV Downloaded", { description: "Spreadsheet ready." });
  };

  const printOfficialReport = () => {
    if (!reportData || reportData.length === 0) {
      return toast.error("Generate a report first");
    }

    const totals = reportData.reduce(
      (acc, r) => {
        acc.tourists += r.tourists;
        acc.operators = Math.max(acc.operators, r.operators);
        acc.manifestos += r.manifestos;
        acc.dives += r.dives;
        acc.revenue += r.revenue;
        return acc;
      },
      { tourists: 0, operators: 0, manifestos: 0, dives: 0, revenue: 0 },
    );

    const filterSummaryHtml = `
      <div style="margin-bottom: 16px; padding: 10px 14px; border: 1px solid #cbd5e1; border-radius: 8px; background: #f8fafc; font-size: 11px; color: #334155;">
        <div style="font-weight: 700; color: #0f172a; margin-bottom: 4px; text-transform: uppercase; letter-spacing: 0.04em;">Applied Report Filters</div>
        <div><strong>Establishment:</strong> ${escapeHtml(establishmentScopeLabel)} &nbsp;|&nbsp; <strong>Date Range:</strong> ${escapeHtml(dateFrom || "Start")} to ${escapeHtml(dateTo || "Present")} &nbsp;|&nbsp; <strong>Verification Status:</strong> ${escapeHtml(statusFilter)}</div>
        <div style="margin-top: 2px;"><strong>Counts Include:</strong> ${escapeHtml(statusScopeLabel)}</div>
      </div>
    `;

    const disclaimerHtml = `
      <div style="margin-top: 20px; padding: 10px 14px; border: 1px solid #f59e0b; border-radius: 8px; background: #fffbeb; font-size: 11px; color: #92400e;">
        <strong>Data Scope Notice:</strong> ${escapeHtml(SUBMITTED_MANIFESTS_DISCLAIMER)}
      </div>
    `;

    const kpiHtml = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">${isFilteredByEstOrStatus ? "Divers Logged" : "Total Registered Tourists"}</div>
          <div class="kpi-value">${totals.tourists.toLocaleString()}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Dives Logged</div>
          <div class="kpi-value">${totals.dives.toLocaleString()}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Submitted Manifestos</div>
          <div class="kpi-value">${totals.manifestos.toLocaleString()}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Estimated Municipal Revenue</div>
          <div class="kpi-value">${formatPhp(totals.revenue)}</div>
        </div>
      </div>
    `;

    const rowsHtml =
      totals.manifestos === 0
        ? `<tr><td colspan="6" class="text-center" style="padding: 18px; color: #64748b;">No submitted manifests for the selected filters.</td></tr>`
        : reportData
            .map(
              (r) => `
      <tr>
        <td class="font-semibold">${escapeHtml(r.period)}</td>
        <td class="text-center">${r.tourists.toLocaleString()}</td>
        <td class="text-center">${r.operators}</td>
        <td class="text-center">${r.manifestos.toLocaleString()}</td>
        <td class="text-center">${r.dives.toLocaleString()}</td>
        <td class="text-right font-mono">${formatPhp(r.revenue)}</td>
      </tr>`,
            )
            .join("");

    const tableHtml = `
      <table>
        <thead>
          <tr>
            <th>Period (${escapeHtml(range)})</th>
            <th class="text-center">${isFilteredByEstOrStatus ? "Divers Logged" : "Tourists"}</th>
            <th class="text-center">Active Operators</th>
            <th class="text-center">Submitted Manifestos</th>
            <th class="text-center">Total Dives</th>
            <th class="text-right">Revenue (PHP)</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
        <tfoot>
          <tr style="background-color: #f1f5f9; font-weight: 700;">
            <td>Total / Summary</td>
            <td class="text-center">${totals.tourists.toLocaleString()}</td>
            <td class="text-center">${totals.operators} max</td>
            <td class="text-center">${totals.manifestos.toLocaleString()}</td>
            <td class="text-center">${totals.dives.toLocaleString()}</td>
            <td class="text-right font-mono">${formatPhp(totals.revenue)}</td>
          </tr>
        </tfoot>
      </table>
    `;

    const diveTypesHtml =
      reportDiveTypes && reportDiveTypes.length > 0
        ? `
      <div style="margin-top: 24px;">
        <h3 style="font-size: 13px; font-weight: 700; color: #0f172a; margin-bottom: 8px; text-transform: uppercase; letter-spacing: 0.05em;">
          Dive Type Aggregation Summary
        </h3>
        <table>
          <thead>
            <tr>
              <th>Dive Type</th>
              <th class="text-center">Manifests Filed</th>
              <th class="text-center">Divers Logged</th>
              <th class="text-right">Activity Share (%)</th>
            </tr>
          </thead>
          <tbody>
            ${reportDiveTypes
              .map(
                (dt) => `
              <tr>
                <td class="font-semibold">${escapeHtml(dt.name)}</td>
                <td class="text-center">${dt.manifests.toLocaleString()}</td>
                <td class="text-center">${dt.dives.toLocaleString()}</td>
                <td class="text-right font-mono">${dt.percentage}%</td>
              </tr>`,
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `
        : "";

    openPrintDocument({
      title: `Municipal Dive Tourism Summary Report (${range.toUpperCase()})`,
      documentType: "Executive Tourism Report",
      periodOrDate: `${dateFrom || "Start"} to ${dateTo || "Present"}`,
      bodyHtml: `${filterSummaryHtml}${kpiHtml}${tableHtml}${diveTypesHtml}${disclaimerHtml}`,
      paperFormat: docFormat.trim() || "A4",
    });
    pushAuditLog(`Printed official ${range} report document (${establishmentScopeLabel}, ${statusFilter})`);
  };

  return (
    <div className="space-y-6">
      {isLive && metrics.isPending && (
        <p
          role="status"
          aria-live="polite"
          className="text-sm text-muted-foreground"
        >
          Loading report metrics&hellip;
        </p>
      )}
      {isLive && metrics.isError && (
        <MetricsError label="report" state={metrics} compact />
      )}
      <Card className="p-6 shadow-elegant">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="font-display font-semibold text-lg">
              Generate report
            </h3>
            <p className="text-sm text-muted-foreground">
              Aggregate submitted municipal tourism manifests by establishment, date range, and verification status.
            </p>
          </div>
          <Button
            className="gradient-primary text-primary-foreground shrink-0 shadow-sm"
            onClick={generateReport}
            disabled={generating || (isLive && metrics.isPending)}
          >
            {generating ? (
              <Loader2 className="size-4 mr-1.5 animate-spin" />
            ) : (
              <FileBarChart className="size-4 mr-1.5" />
            )}
            {generating ? "Generating…" : "Generate report"}
          </Button>
        </div>

        <div className="mt-5 flex flex-col gap-3 rounded-xl border border-border/60 bg-secondary/40 p-3 sm:flex-row sm:flex-wrap sm:items-center">
          <Tabs
            value={range}
            onValueChange={(v) => {
              setRange(v);
              setReportData(null);
              setReportDiveTypes(null);
            }}
          >
            <TabsList className="bg-secondary">
              <TabsTrigger value="daily">Daily</TabsTrigger>
              <TabsTrigger value="weekly">Weekly</TabsTrigger>
              <TabsTrigger value="monthly">Monthly</TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="hidden sm:block h-6 w-px bg-border" />

          {/* Quick Presets */}
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              onClick={() => applyPreset("30d")}
              className="h-8 text-xs px-2.5"
            >
              30d
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => applyPreset("thisMonth")}
              className="h-8 text-xs px-2.5"
            >
              This Month
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => applyPreset("lastMonth")}
              className="h-8 text-xs px-2.5"
            >
              Last Month
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => applyPreset("ytd")}
              className="h-8 text-xs px-2.5"
            >
              YTD
            </Button>
          </div>

          <div className="hidden sm:block h-6 w-px bg-border" />

          <div className="flex items-center gap-2">
            <Label className="text-xs text-muted-foreground whitespace-nowrap">
              From
            </Label>
            <Input
              type="date"
              max={dateTo || todayInManila()}
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(clampDateToToday(e.target.value));
                setReportData(null);
                setReportDiveTypes(null);
              }}
              className="w-36 h-8 text-xs"
            />
          </div>
          <div className="flex items-center gap-2">
            <Label className="text-xs text-muted-foreground whitespace-nowrap">
              To
            </Label>
            <Input
              type="date"
              min={dateFrom || undefined}
              max={todayInManila()}
              value={dateTo}
              onChange={(e) => {
                setDateTo(clampDateToToday(e.target.value));
                setReportData(null);
                setReportDiveTypes(null);
              }}
              className="w-36 h-8 text-xs"
            />
          </div>

          <div className="hidden sm:block h-6 w-px bg-border" />

          {/* Establishment & Verification Status Filters */}
          <div className="flex items-center gap-2">
            <Label className="text-xs text-muted-foreground whitespace-nowrap">
              Establishment
            </Label>
            <Select
              value={establishmentFilter}
              onValueChange={(v) => {
                setEstablishmentFilter(v);
                setReportData(null);
                setReportDiveTypes(null);
              }}
            >
              <SelectTrigger className="w-48 h-8 text-xs bg-background">
                <SelectValue placeholder="All Establishments" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="All">All Establishments</SelectItem>
                {establishmentOptions.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-2">
            <Label className="text-xs text-muted-foreground whitespace-nowrap">
              Status
            </Label>
            <Select
              value={statusFilter}
              onValueChange={(v) => {
                setStatusFilter(v as ReportVerificationStatus);
                setReportData(null);
                setReportDiveTypes(null);
              }}
            >
              <SelectTrigger className="w-36 h-8 text-xs bg-background">
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="All">All Statuses</SelectItem>
                <SelectItem value="Approved">Verified (Approved)</SelectItem>
                <SelectItem value="Pending">Pending</SelectItem>
                <SelectItem value="Rejected">Rejected</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Submitted-Records Disclaimer */}
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
          <Info className="size-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span>{SUBMITTED_MANIFESTS_DISCLAIMER}</span>
        </div>
      </Card>

      {/* Export Action Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card
          className="p-5 shadow-elegant border-border/60 hover:border-primary/40 hover:shadow-glow transition-all cursor-pointer group"
          onClick={printOfficialReport}
        >
          <div className="flex items-start gap-4">
            <div className="size-11 rounded-xl bg-primary-soft text-primary flex items-center justify-center group-hover:gradient-primary group-hover:text-primary-foreground transition-colors shrink-0 mt-0.5">
              <Printer className="size-5" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-display font-semibold text-foreground group-hover:text-primary transition-colors">
                Print PDF Report
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">
                Formatted {docFormat.trim() || "A4"} document for tourism office.
              </div>
              <div
                className="flex items-center gap-2 mt-2.5"
                onClick={(e) => e.stopPropagation()}
              >
                <span className="text-[11px] text-muted-foreground whitespace-nowrap">Format:</span>
                <Input
                  value={docFormat}
                  onChange={(e) => setDocFormat(e.target.value)}
                  placeholder="e.g. A4, Letter, Legal"
                  className="h-6 w-24 text-xs px-2 py-0 bg-background"
                />
                <div className="flex items-center gap-1">
                  {["A4", "Letter", "Legal"].map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setDocFormat(fmt)}
                      className={`text-[10px] px-1.5 py-0.5 rounded border transition-colors ${
                        docFormat === fmt
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-muted/60 text-muted-foreground hover:bg-muted border-border"
                      }`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </Card>

        <Card
          className="p-5 shadow-elegant border-border/60 hover:border-primary/40 hover:shadow-glow transition-all cursor-pointer group"
          onClick={exportCsv}
        >
          <div className="flex items-center gap-4">
            <div className="size-11 rounded-xl bg-primary-soft text-primary flex items-center justify-center group-hover:gradient-primary group-hover:text-primary-foreground transition-colors shrink-0">
              <FileDown className="size-5" />
            </div>
            <div>
              <div className="font-display font-semibold text-foreground group-hover:text-primary transition-colors">
                Export Raw Data as CSV
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">
                Full tabular breakdown for Excel and Google Sheets.
              </div>
            </div>
          </div>
        </Card>
      </div>

      {reportData && (
        <div className="space-y-4">
          <SectionCard
            title={`Report preview — ${range.charAt(0).toUpperCase() + range.slice(1)} (${dateFrom || "Start"} to ${dateTo || "Present"})`}
          >
            {/* Applied Filters Header */}
            <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="outline" className="gap-1">
                <Building2 className="size-3" />
                Establishment: {establishmentScopeLabel}
              </Badge>
              <Badge variant="outline">
                Verification Status: {statusFilter}
              </Badge>
              <Badge variant="secondary" className="font-normal">
                Counts include: {statusScopeLabel}
              </Badge>
            </div>

            {totalGeneratedManifests === 0 ? (
              <div className="rounded-lg border border-dashed border-border/70 bg-muted/20 py-8 text-center text-sm text-muted-foreground">
                No submitted manifests for the selected filters.
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="bg-secondary/50">
                    <TableHead>Period</TableHead>
                    <TableHead>
                      {isFilteredByEstOrStatus ? "Divers Logged" : "Tourists"}
                    </TableHead>
                    <TableHead>Operators</TableHead>
                    <TableHead>Submitted Manifestos</TableHead>
                    <TableHead>Dives</TableHead>
                    <TableHead className="text-right">Revenue</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {reportData.map((r, i) => (
                    <TableRow key={i}>
                      <TableCell className="font-medium">{r.period}</TableCell>
                      <TableCell>{r.tourists.toLocaleString()}</TableCell>
                      <TableCell>{r.operators}</TableCell>
                      <TableCell>{r.manifestos.toLocaleString()}</TableCell>
                      <TableCell>{r.dives.toLocaleString()}</TableCell>
                      <TableCell className="text-right font-mono">
                        {formatPhp(r.revenue)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </SectionCard>

          {reportDiveTypes && reportDiveTypes.length > 0 && (
            <SectionCard title="Report Dive Type Aggregation">
              <Table>
                <TableHeader>
                  <TableRow className="bg-secondary/50">
                    <TableHead>Dive Type</TableHead>
                    <TableHead className="text-center">Manifests Filed</TableHead>
                    <TableHead className="text-center">Total Divers Logged</TableHead>
                    <TableHead className="text-right">Activity Share</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {reportDiveTypes.map((dt, i) => (
                    <TableRow key={i}>
                      <TableCell className="font-semibold text-foreground">
                        <div className="flex items-center gap-2">
                          <span
                            className="size-2.5 rounded-sm shrink-0"
                            style={{
                              background: TYPE_COLORS[i % TYPE_COLORS.length],
                            }}
                          />
                          {dt.name}
                        </div>
                      </TableCell>
                      <TableCell className="text-center font-mono">
                        {dt.manifests.toLocaleString()}
                      </TableCell>
                      <TableCell className="text-center font-mono">
                        {dt.dives.toLocaleString()}
                      </TableCell>
                      <TableCell className="text-right font-mono">
                        <Badge variant="outline" className="text-xs font-bold">
                          {dt.percentage}%
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </SectionCard>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <SectionCard title="Trend — Dives over time">
          <div className="h-80">
            {isEmptyChartData(filteredTrends) ? (
              <ChartEmptyState
                className="h-80"
                message="No submitted manifests for the selected filters."
              />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={filteredTrends} margin={{ left: -12 }}>
                  <defs>
                    <linearGradient id="rpt" x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="0%"
                        stopColor="var(--color-primary)"
                        stopOpacity={0.4}
                      />
                      <stop
                        offset="100%"
                        stopColor="var(--color-primary)"
                        stopOpacity={0}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    stroke="var(--color-border)"
                    strokeDasharray="3 6"
                    vertical={false}
                  />
                  <XAxis dataKey="m" {...chartAxisProps} />
                  <YAxis {...chartAxisProps} />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Area
                    type="monotone"
                    dataKey="dives"
                    stroke="var(--color-primary)"
                    strokeWidth={2.5}
                    fill="url(#rpt)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </SectionCard>

        <SectionCard
          title="Dive Type Aggregation"
          insight="reports.diveTypeDistribution"
        >
          {isEmptyChartData(diveTypeChartData) ? (
            <ChartEmptyState
              className="h-80"
              message="No submitted manifests for the selected filters."
            />
          ) : (
            <div className="h-80 flex flex-col justify-between">
              <div className="flex-1 min-h-[210px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={diveTypeChartData}
                      cx="50%"
                      cy="50%"
                      innerRadius={55}
                      outerRadius={88}
                      paddingAngle={3}
                      dataKey="value"
                      stroke="none"
                    >
                      {diveTypeChartData.map((_, i) => (
                        <Cell
                          key={i}
                          fill={TYPE_COLORS[i % TYPE_COLORS.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val, name, item) => [
                        `${val}% (${item.payload.dives?.toLocaleString() ?? 0} divers, ${item.payload.manifests?.toLocaleString() ?? 0} manifests)`,
                        name,
                      ]}
                      contentStyle={chartTooltipStyle}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 pt-2 border-t border-border/40">
                {diveTypeChartData.map((t, i) => (
                  <div
                    key={t.name}
                    className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <span
                      className="size-2.5 rounded-sm shrink-0"
                      style={{
                        background: TYPE_COLORS[i % TYPE_COLORS.length],
                      }}
                    />
                    <span className="font-medium text-foreground">{t.name}</span>
                    <span className="text-[11px] text-muted-foreground">
                      ({t.value}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </SectionCard>
      </div>

      {/* Last Submission Date per Establishment */}
      {isLive && establishmentSubmissionSummary.length > 0 && (
        <SectionCard
          title="Establishment Submission Activity"
          subtitle="Submitted manifest counts in the selected date window and the latest submission date per establishment."
        >
          <div className="max-h-80 overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-secondary/50">
                  <TableHead>Establishment</TableHead>
                  <TableHead className="text-center">Submitted in Range</TableHead>
                  <TableHead className="text-center">Divers Logged</TableHead>
                  <TableHead className="text-right">Last Submission Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {establishmentSubmissionSummary.map((row) => (
                  <TableRow key={row.name}>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell className="text-center font-mono">
                      {row.submittedInRange > 0 ? (
                        row.submittedInRange.toLocaleString()
                      ) : (
                        <span className="text-muted-foreground text-xs">
                          No submitted manifests
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-center font-mono">
                      {row.submittedInRange > 0
                        ? row.diversInRange.toLocaleString()
                        : "—"}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">
                      {row.lastSubmissionDate ? (
                        row.lastSubmissionDate
                      ) : (
                        <Badge variant="outline" className="text-[10px] text-muted-foreground font-normal">
                          No submitted manifests
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </SectionCard>
      )}
    </div>
  );
}
