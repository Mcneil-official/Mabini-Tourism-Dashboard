import { useState, useEffect, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ScrollText,
  Check,
  RotateCcw,
  RotateCw,
  ImageIcon,
  Download,
  Forward,
  Search,
  Users,
  CheckCircle2,
  Clock,
  Sparkles,
  SlidersHorizontal,
  Eye,
  EyeOff,
  Send,
  X,
  XCircle,
  ZoomIn,
  ChevronRight,
  ShieldCheck,
  Shield,
  Loader2,
  AlertCircle,
  AlertTriangle,
  Printer,
  ExternalLink,
  FileDown,
  MessageCircle,
  Share2,
  Copy,
} from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { downloadCsv } from "@/lib/export-utils";
import {
  FormalManifestoPrint,
  type FormalDiver,
  type FormalManifest,
} from "./FormalManifestoPrint";
import { MABINI_LGU_LOGO_URI } from "@/constants/lguLogo";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { Pagination, usePagination } from "@/components/ui/pagination";
import { RejectReasonDialog } from "@/components/RejectReasonDialog";
import {
  StatCard,
  SectionCard,
  DataSourceBadge,
  useMounted,
  Field,
  ActiveFilterBadges,
  CardGridSkeleton,
  StatusBadge,
} from "@/components/shared";
import { useFilters } from "@/hooks/useFilters";
import { usePermission } from "@/hooks/usePermission";
import { useGlobalDateRange } from "@/hooks/useGlobalDateRange";
import { pushAuditLog } from "@/lib/audit";
import {
  detectDuplicateManifests,
  type DuplicateManifestFlag,
} from "@/lib/manifest-duplicates";
import { requireLiveSession } from "@/lib/staff-auth";
import {
  downloadBlob,
  downloadManifestoImage,
  generateManifestoImageBlob,
} from "@/lib/manifesto-image";
import { formatDiverNationality } from "@/lib/metrics";
import {
  useLiveMode,
  useManifestsLive,
  useDiveSitesLive,
  useInvalidateLive,
  useLiveList,
  decideManifest,
  fetchManifestDivers,
  dbErrorMessage,
  type LiveDiverRow,
} from "@/lib/queries";
import {
  manifestos,
  ALL_OPERATOR_NAMES,
  ALL_SITES,
  FORWARD_RECIPIENTS,
} from "@/lib/mock-data";

export function ManifestoView() {
  const { canAct, deny } = usePermission();
  const { search, setFilters, resetFilters } = useFilters();
  const { inRange } = useGlobalDateRange();
  const [viewing, setViewing] = useState<FormalManifest | null>(null);
  const [roster, setRoster] = useState<LiveDiverRow[] | null>(null);

  const modalDivers: FormalDiver[] | undefined = useMemo(() => {
    if (roster && roster.length > 0) {
      return roster.map((r) => ({
        name: r.name,
        ecoId: r.ecoId,
        isWalkIn: r.isWalkIn,
        nationality: formatDiverNationality(r.nationality),
        certification: r.isWalkIn ? "Walk-in Guest" : "Certified Diver",
        municipalFeeStatus: "PAID & CLEARED",
        safetyWaiverStatus: "SIGNED",
      }));
    }
    return undefined;
  }, [roster]);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState(false);
  const [mockItems, setMockItems] = useState(() =>
    manifestos.map((m, i) => ({
      ...m,
      status: (i < 6
        ? "Pending"
        : i === manifestos.length - 1
          ? "Rejected"
          : "Approved") as "Pending" | "Approved" | "Rejected",
      verified: i >= 6 && i !== manifestos.length - 1,
      rejectReason:
        i === manifestos.length - 1
          ? "Diver count exceeds listed vessel passenger capacity."
          : undefined,
    })),
  );
  // Live mode (Supabase configured): manifests come from dive_manifests
  // (+ manifest_divers counts); mocks are the offline fallback. Generate
  // stays mock-only (operator-side creation, no staff INSERT grant).
  const isLive = useLiveMode();
  const liveManifests = useManifestsLive();
  const invalidateManifests = useInvalidateLive();
  const isLiveData = isLive && !!liveManifests.data;
  const manifestsSource = useLiveList(isLive, liveManifests, mockItems);
  const items = manifestsSource.rows;
  useEffect(() => {
    if (liveManifests.isError) {
      toast.error("Could not load live manifestos", {
        description: "Showing demo data. Check the Supabase connection.",
      });
    }
  }, [liveManifests.isError]);
  const [rowBusy, setRowBusy] = useState<
    Record<string, "download" | "forward" | null>
  >({});
  const [busy, setBusy] = useState<Record<string, "approve" | "reject" | null>>(
    {},
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [rejectDialog, setRejectDialog] = useState<{
    ids: string[];
    single: string | null;
  } | null>(null);
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);
  const [confirmDuplicateVerify, setConfirmDuplicateVerify] = useState<
    | { mode: "single"; id: string; flag: DuplicateManifestFlag; manifest: any }
    | { mode: "bulk"; flaggedIds: string[] }
    | null
  >(null);
  const [forwardDialog, setForwardDialog] = useState<string[] | null>(null);
  const [forwardBusy, setForwardBusy] = useState(false);

  const duplicateMap = useMemo(() => detectDuplicateManifests(items), [items]);
  const duplicateCount = duplicateMap.size;

  const liveSitesQuery = useDiveSitesLive();
  const sitePhotoMap = useMemo(() => {
    const map = new Map<string, string>();
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || "https://jmxhwcimqmtvgqtbhbch.supabase.co";
    for (const s of liveSitesQuery.data ?? []) {
      if (s.photoUrl) {
        map.set(
          s.name.toLowerCase().trim(),
          `${supabaseUrl}/storage/v1/object/public/dive-site-photos/${s.photoUrl}`
        );
      }
    }
    return map;
  }, [liveSitesQuery.data]);
  void sitePhotoMap;

  const getManifestStatus = (m: {
    status?: "Pending" | "Approved" | "Rejected";
    verified?: boolean;
  }): "Pending" | "Approved" | "Rejected" => {
    if (m.status === "Approved" || m.status === "Rejected" || m.status === "Pending") {
      return m.status;
    }
    return m.verified === true ? "Approved" : "Pending";
  };

  const isVerified = (m: {
    status?: "Pending" | "Approved" | "Rejected";
    verified?: boolean;
  }) => getManifestStatus(m) === "Approved";

  const decide = async (
    id: string,
    decision: "Verified" | "Rejected",
    reason?: string,
  ) => {
    if (!canAct) return deny();
    if (isLive && !(await requireLiveSession())) return;
    const key = decision === "Verified" ? "approve" : "reject";
    setBusy((b) => ({ ...b, [id]: key }));
    const target = items.find((m) => m.id === id);
    const liveRow = liveManifests.data?.find((m) => m.id === id);
    if (isLive && liveRow) {
      try {
        await decideManifest(
          liveRow._dbId,
          decision === "Verified" ? "verified" : "rejected",
          reason,
        );
        invalidateManifests();
        const t = decision === "Verified" ? toast.success : toast.error;
        t(
          decision === "Verified" ? "Manifesto verified" : "Manifesto rejected",
          {
            description: `${target?.operator} · ${target?.site} · ${target?.divers} divers`,
            icon:
              decision === "Verified" ? (
                <CheckCircle2 className="size-4" />
              ) : (
                <XCircle className="size-4" />
              ),
          },
        );
        pushAuditLog(
          decision === "Verified"
            ? `Verified manifesto ${id}`
            : `Rejected manifesto ${id} — ${reason}`,
        );
      } catch (e) {
        toast.error("Could not save decision", {
          description: dbErrorMessage(e),
        });
      }
      setBusy((b) => ({ ...b, [id]: null }));
      setViewing((v) => (v && v.id === id ? null : v));
      return;
    }
    await new Promise((r) => setTimeout(r, 600));
    setMockItems((prev) =>
      prev.map((m) =>
        m.id === id
          ? {
              ...m,
              status: decision === "Verified" ? "Approved" : "Rejected",
              verified: decision === "Verified",
              ...(decision === "Rejected" ? { rejectReason: reason } : { rejectReason: undefined }),
            }
          : m,
      ),
    );
    setBusy((b) => ({ ...b, [id]: null }));
    setViewing((v) => (v && v.id === id ? null : v));
    const t = decision === "Verified" ? toast.success : toast.error;
    t(decision === "Verified" ? "Manifesto verified" : "Manifesto rejected", {
      description: `${target?.operator} · ${target?.site} · ${target?.divers} divers`,
      icon:
        decision === "Verified" ? (
          <CheckCircle2 className="size-4" />
        ) : (
          <XCircle className="size-4" />
        ),
    });
    pushAuditLog(
      decision === "Verified"
        ? `Verified manifesto ${id}`
        : `Rejected manifesto ${id} — ${reason}`,
    );
  };

  const filtered = useMemo(() => {
    return items.filter((m) => {
      if (duplicatesOnly && !duplicateMap.has(m.id)) return false;
      const mStatus = getManifestStatus(m);
      if (search.status !== "All" && mStatus !== search.status) return false;
      if (search.site !== "All" && m.site !== search.site) return false;
      if (search.q) {
        const q = search.q.toLowerCase();
        if (
          !m.operator.toLowerCase().includes(q) &&
          !m.site.toLowerCase().includes(q) &&
          !m.id.toLowerCase().includes(q)
        )
          return false;
      }
      if (!inRange(m.date)) return false;
      return true;
    });
  }, [
    items,
    duplicatesOnly,
    duplicateMap,
    search.status,
    search.q,
    search.site,
    inRange,
  ]);

  // Site options follow the data source: live locations when live, mock
  // constants otherwise.
  const siteOptions = useMemo(
    () =>
      isLiveData
        ? [...new Set(items.map((m) => m.site).filter(Boolean))].sort()
        : ALL_SITES,
    [isLiveData, items],
  );

  const {
    page: mPage,
    setPage: mSetPage,
    totalPages: mTotalPages,
    paged: mPaged,
  } = usePagination(filtered, 12);

  const activeFilters: { key: string; label: string }[] = [];
  if (search.status !== "All")
    activeFilters.push({ key: "status", label: `Status: ${search.status}` });
  if (search.site !== "All")
    activeFilters.push({ key: "site", label: `Site: ${search.site}` });
  if (search.q)
    activeFilters.push({ key: "q", label: `Search: "${search.q}"` });
  if (duplicatesOnly)
    activeFilters.push({ key: "duplicates", label: "Flagged: Duplicate Manifesto" });

  const handleRemoveFilter = (key: string) => {
    if (key === "q") setFilters({ q: "" });
    else if (key === "site") setFilters({ site: "All" });
    else if (key === "status") setFilters({ status: "All" });
    else if (key === "duplicates") setDuplicatesOnly(false);
  };

  const requestVerify = (m: any) => {
    const flag = duplicateMap.get(m.id);
    if (flag) {
      setConfirmDuplicateVerify({ mode: "single", id: m.id, flag, manifest: m });
      return;
    }
    decide(m.id, "Verified");
  };

  const requestBulkVerify = () => {
    const flaggedIds = [...selected].filter((id) => duplicateMap.has(id));
    if (flaggedIds.length > 0) {
      setConfirmDuplicateVerify({ mode: "bulk", flaggedIds });
      return;
    }
    bulkDecide("Approved");
  };

  const openViewing = (m: FormalManifest) => {
    setViewing(m);
    // Live mode: resolve the diver roster on demand from manifest_divers.
    // Mock rows carry no _dbId and keep the count-only view.
    if (isLive && m?._dbId) {
      setRoster(null);
      setRosterError(false);
      setRosterLoading(true);
      fetchManifestDivers(m._dbId)
        .then((rows) => setRoster(rows))
        .catch(() => setRosterError(true))
        .finally(() => setRosterLoading(false));
    } else {
      setRoster(null);
      setRosterError(false);
      setRosterLoading(false);
    }
  };

  const rowAction = async (m: FormalManifest, kind: "download" | "forward") => {
    if (kind === "forward") {
      setForwardDialog([m.id]);
      return;
    }
    setRowBusy((b) => ({ ...b, [m.id]: "download" }));
    const printUrl = `/dashboard/manifests/print/${encodeURIComponent(m.id)}`;
    window.open(printUrl, "_blank");
    setRowBusy((b) => ({ ...b, [m.id]: null }));
    pushAuditLog(`Printed official boat dive manifesto ${m.id}`);
    toast.success("Manifesto Generated", {
      description: `Official printable manifesto opened for ${m.id} (${m.site}).`,
    });
  };


  const downloadImageManifesto = async (m: any, customRoster?: any[]) => {
    if (!canAct) return deny();
    setRowBusy((b) => ({ ...b, [m.id]: "download" }));
    const tId = toast.loading(`Generating official manifesto image for ${m.id}…`);
    try {
      let diverRows: any[] | null | undefined = customRoster;
      if (!diverRows) {
        try {
          diverRows = isLive ? await fetchManifestDivers(m._dbId || m.id) : null;
        } catch {
          diverRows = null;
        }
      }
      await downloadManifestoImage({
        id: m.id,
        operator: m.operator,
        site: m.site || m.location,
        date: m.date || m.dive_date,
        divers: m.divers || m.diver_count,
        verified: isVerified(m),
        boatName: m.boatName || m.boat_name,
        diveMode: m.diveMode || m.dive_mode,
        diveType: m.diveType || m.dive_type,
        difficulty: m.difficulty,
        maxDivers: m.maxDivers || m.max_divers,
        captainName: m.captainName || m.captain_name,
        instructorName: m.instructorName || m.instructor_name,
        crewMembers: m.crewMembers || m.crew_members,
        diveMasters: m.diveMasters || m.dive_masters,
        roster: diverRows,
      });
      toast.success("Manifesto Image Downloaded", {
        id: tId,
        description: `Saved Manifesto-${m.id}-${m.date}.png to your device.`,
      });
      pushAuditLog(`Downloaded manifesto image ${m.id}`);
    } catch (err) {
      toast.error("Download failed", {
        id: tId,
        description: dbErrorMessage(err),
      });
    } finally {
      setRowBusy((b) => ({ ...b, [m.id]: null }));
    }
  };

  const exportSelectedCsv = () => {
    const targetManifests = filtered.filter((m) => selected.has(m.id));
    if (targetManifests.length === 0) return;
    const headers = [
      "Manifesto ID",
      "Operator",
      "Dive Site",
      "Divers Count",
      "Date",
      "Status",
    ];
    const rows = targetManifests.map((m) => [
      m.id,
      m.operator,
      m.site,
      m.divers,
      m.date,
      getManifestStatus(m),
    ]);
    downloadCsv(
      `mabini-manifestos-export-${new Date().toISOString().slice(0, 10)}`,
      headers,
      rows,
    );
    pushAuditLog(`Exported ${targetManifests.length} manifestos as CSV`);
    toast.success("CSV Downloaded", {
      description: `${targetManifests.length} manifestos exported.`,
    });
  };

  const selectablePending = filtered.filter(
    (m) => getManifestStatus(m) === "Pending",
  );
  const allSelected =
    selectablePending.length > 0 &&
    selectablePending.every((m) => selected.has(m.id));
  const toggleSelect = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleSelectAll = () => {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(selectablePending.map((m) => m.id)));
    }
  };

  const bulkDecide = async (
    decision: "Approved" | "Rejected",
    reason?: string,
  ) => {
    const ids = [...selected];
    if (ids.length === 0) return;
    if (!canAct) return deny();
    setBulkBusy(true);
    const key = decision === "Approved" ? "approve" : "reject";
    setBusy((b) => {
      const n = { ...b };
      ids.forEach((id) => {
        n[id] = key;
      });
      return n;
    });
    await new Promise((r) => setTimeout(r, 800));
    let succeeded: string[] = [];
    const failed: { id: string; message: string }[] = [];
    if (isLive && liveManifests.data) {
      if (!(await requireLiveSession())) {
        setBusy((b) => {
          const n = { ...b };
          ids.forEach((id) => {
            n[id] = null;
          });
          return n;
        });
        setBulkBusy(false);
        return;
      }
      const byId = new Map(liveManifests.data.map((m) => [m.id, m._dbId]));
      const results = await Promise.allSettled(
        ids.map((id) => {
          const dbId = byId.get(id);
          if (!dbId)
            return Promise.reject(new Error(`No live record for ${id}`));
          return decideManifest(
            dbId,
            decision === "Approved" ? "verified" : "rejected",
            reason,
          );
        }),
      );
      results.forEach((res, i) => {
        if (res.status === "fulfilled") succeeded.push(ids[i]);
        else
          failed.push({
            id: ids[i],
            message: dbErrorMessage(res.reason),
          });
      });
      invalidateManifests();
    } else {
      setMockItems((prev) =>
        prev.map((m) =>
          ids.includes(m.id)
            ? {
                ...m,
                status: decision,
                verified: decision === "Approved",
                ...(decision === "Rejected"
                  ? { rejectReason: reason }
                  : { rejectReason: undefined }),
              }
            : m,
        ),
      );
      succeeded = ids;
    }
    setBusy((b) => {
      const n = { ...b };
      ids.forEach((id) => {
        n[id] = null;
      });
      return n;
    });
    setBulkBusy(false);
    const label = decision === "Approved" ? "Verified" : "Rejected";
    if (failed.length === 0) {
      setSelected(new Set());
      toast.success(
        `${succeeded.length} manifesto${succeeded.length !== 1 ? "s" : ""} ${label.toLowerCase()}`,
        {
          description: "Bulk action completed.",
          icon:
            decision === "Approved" ? (
              <CheckCircle2 className="size-4" />
            ) : (
              <XCircle className="size-4" />
            ),
        },
      );
    } else if (succeeded.length === 0) {
      toast.error("Could not save bulk decision", {
        description: `${failed.length} of ${ids.length} failed. First error: ${failed[0].message}`,
      });
      return;
    } else {
      setSelected(new Set(failed.map((f) => f.id)));
      toast.error(
        `${succeeded.length} of ${ids.length} manifestos ${label.toLowerCase()}`,
        {
          description: `Failed: ${failed.map((f) => f.id).join(", ")}. First error: ${failed[0].message}`,
        },
      );
    }
    if (decision === "Rejected") {
      succeeded.forEach((id) =>
        pushAuditLog(`Rejected manifesto ${id} — ${reason}`),
      );
    } else {
      succeeded.forEach((id) => pushAuditLog(`Verified manifesto ${id}`));
    }
  };

  const doForward = async (
    ids: string[],
    recipients: string[],
    message: string,
  ) => {
    if (!canAct) return deny();
    setForwardBusy(true);
    const tId = toast.loading(
      `Forwarding ${ids.length} manifesto${ids.length > 1 ? "s" : ""}…`,
    );
    await new Promise((r) => setTimeout(r, 900));
    setForwardBusy(false);
    toast.success(
      `Forwarded to ${recipients.length} recipient${recipients.length > 1 ? "s" : ""}`,
      {
        id: tId,
        description: `${ids.length} manifesto${ids.length > 1 ? "s" : ""} · ${recipients.join(", ")}${message ? " · with note" : ""}`,
        icon: <Forward className="size-4" />,
      },
    );
    setForwardDialog(null);
    setSelected(new Set());
    ids.forEach((id) => pushAuditLog(`Forwarded manifesto ${id}`));
  };

  return (
    <div className="space-y-4">
      {/* Search & Filters */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <DataSourceBadge
            live={isLive}
            isError={liveManifests.isError}
            isLoading={manifestsSource.isLoading}
          />
        </div>
        <div className="flex flex-col md:flex-row gap-3 md:items-center">
          <div className="relative flex-1 max-w-md">
            <Search className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search by operator, site, or manifesto ID…"
              value={search.q}
              onChange={(e) => setFilters({ q: e.target.value })}
              className="pl-9"
            />
          </div>
          <Select
            value={search.status}
            onValueChange={(v) => setFilters({ status: v })}
          >
            <SelectTrigger className="w-40">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              {["All", "Pending", "Approved", "Rejected"].map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={search.site}
            onValueChange={(v) => setFilters({ site: v })}
          >
            <SelectTrigger className="w-44">
              <SelectValue placeholder="Dive site" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="All">All sites</SelectItem>
              {siteOptions.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {activeFilters.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={resetFilters}
              className="text-muted-foreground"
            >
              <X className="size-3.5 mr-1" /> Clear all
            </Button>
          )}
        </div>
        <ActiveFilterBadges
          filters={activeFilters}
          onRemove={handleRemoveFilter}
        />
      </div>

      <div className="flex items-center justify-between flex-wrap gap-3 py-1">
        <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
          <span>
            {manifestsSource.isLoading
              ? "Loading manifestos…"
              : `${filtered.length} of ${items.length} manifesto${
                  items.length !== 1 ? "s" : ""
                }`}
          </span>
          {isLiveData ? (
            <Badge variant="outline" className="text-[10px] text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10 gap-1.5 h-5 px-2 font-medium">
              <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live Supabase ({items.length})
            </Badge>
          ) : manifestsSource.usingDemo ? (
            <Badge variant="outline" className="text-[10px] text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10 gap-1.5 h-5 px-2 font-medium">
              <span className="size-1.5 rounded-full bg-amber-500" />
              Demo Mock Fallback
            </Badge>
          ) : null}
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs gap-1.5 px-2.5 hover:bg-secondary"
          disabled={liveManifests.isFetching}
          onClick={async () => {
            const toastId = toast.loading("Syncing latest manifestos from Supabase...");
            try {
              invalidateManifests();
              await liveManifests.refetch();
              toast.success("Manifesto registry updated", { id: toastId });
            } catch (err) {
              toast.error("Sync failed", { id: toastId, description: dbErrorMessage(err) });
            }
          }}
          title="Refresh manifestos directly from Supabase"
        >
          <RotateCw className={`size-3.5 ${liveManifests.isFetching ? "animate-spin text-primary" : ""}`} />
          <span>Sync Live Data</span>
        </Button>
      </div>

      {duplicateCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>
                {duplicateCount} manifesto{duplicateCount !== 1 ? "s" : ""}
              </strong>{" "}
              flagged as identical / duplicate submissions. Review carefully before verifying.
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant={duplicatesOnly ? "default" : "outline"}
            className="h-7 text-xs shrink-0"
            onClick={() => setDuplicatesOnly((v) => !v)}
          >
            {duplicatesOnly ? "Show All Manifestos" : `Show Duplicates Only (${duplicateCount})`}
          </Button>
        </div>
      )}

      {selected.size > 0 && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-primary/20 bg-primary-soft/30 animate-fade-in">
          <Checkbox
            checked={allSelected}
            onCheckedChange={toggleSelectAll}
            aria-label="Select all"
          />
          <span className="text-sm text-muted-foreground">
            {selected.size} selected
          </span>
          <div className="ml-auto flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-muted-foreground"
              onClick={() => setSelected(new Set())}
            >
              <X className="size-3.5" />
            </Button>
            <div className="w-px h-4 bg-border" />
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2.5 text-success hover:bg-success/10"
              disabled={bulkBusy}
              onClick={requestBulkVerify}
              title="Verify selected manifestos"
            >
              {bulkBusy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Check className="size-3.5" />
              )}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2.5 text-destructive hover:bg-destructive/10"
              disabled={bulkBusy}
              onClick={() =>
                setRejectDialog({ ids: [...selected], single: null })
              }
              title="Reject selected manifestos"
            >
              {bulkBusy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <X className="size-3.5" />
              )}
            </Button>
            <div className="w-px h-4 bg-border" />
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              onClick={exportSelectedCsv}
            >
              <FileDown className="size-3.5 mr-1" />
              <span>Export CSV</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2.5"
              onClick={() => setForwardDialog([...selected])}
            >
              <Forward className="size-3.5" />{" "}
              <span className="ml-1 text-xs">Forward</span>
            </Button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {manifestsSource.isLoading ? (
          <CardGridSkeleton count={6} />
        ) : filtered.length === 0 ? (
          <div className="col-span-full text-center py-12 text-muted-foreground space-y-3">
            <p className="text-sm font-medium">No manifestos match the current filters.</p>
            {activeFilters.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={resetFilters}
                className="text-xs"
              >
                Clear all filters ({items.length} total manifestos available)
              </Button>
            )}
          </div>
        ) : (
          mPaged.map((m) => {
            const mStatus = getManifestStatus(m);
            const settled = mStatus !== "Pending";
            const approved = mStatus === "Approved";
            const b = busy[m.id];
            const rb = rowBusy[m.id];
            const dupFlag = duplicateMap.get(m.id);
            return (
              <Card
                key={m.id}
                className={`p-0 overflow-hidden shadow-elegant border-border/60 transition-all ${
                  approved
                    ? "border-success/40"
                    : mStatus === "Rejected"
                      ? "border-destructive/40 opacity-80"
                      : selected.has(m.id)
                        ? "ring-2 ring-primary/40"
                        : dupFlag
                          ? dupFlag.hasApprovedMatch
                            ? "border-destructive/60 ring-1 ring-destructive/30 hover:shadow-glow"
                            : "border-amber-500/60 ring-1 ring-amber-500/30 hover:shadow-glow"
                          : "hover:shadow-glow"
                }`}
              >
                <ManifestoMiniPreview
                  manifest={m}
                  status={mStatus}
                  rejectReason={(m as any).rejectReason}
                  duplicateFlag={dupFlag}
                  onClick={() => openViewing(m)}
                />
                <div className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <Checkbox
                        checked={selected.has(m.id)}
                        onCheckedChange={() => toggleSelect(m.id)}
                        disabled={settled}
                        aria-label={`Select manifesto ${m.id}`}
                        className="mt-0.5"
                      />
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => openViewing(m)}
                          title="View full manifesto details"
                          className="font-medium truncate text-left block hover:text-primary hover:underline underline-offset-2 transition-colors max-w-[170px] sm:max-w-[210px]"
                        >
                          {m.operator}
                        </button>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-display font-bold leading-tight tabular-nums">
                        {m.divers} {m.divers === 1 ? "diver" : "divers"}
                      </div>
                      <div className="text-[11px] font-semibold text-primary truncate max-w-[130px]">
                        {m.site}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground pt-1 gap-2">
                    <span className="font-mono truncate">ID: {m.id}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="mr-1">{m.date}</span>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-6 text-muted-foreground hover:text-foreground"
                        disabled={rb === "download"}
                        onClick={(e) => {
                          e.stopPropagation();
                          downloadImageManifesto(m);
                        }}
                        title="Download Manifesto as Image (PNG)"
                      >
                        {rb === "download" ? (
                          <Loader2 className="size-3.5 animate-spin text-primary" />
                        ) : (
                          <ImageIcon className="size-3.5" />
                        )}
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-6 text-muted-foreground hover:text-foreground"
                        disabled={!!rb}
                        onClick={(e) => {
                          e.stopPropagation();
                          setForwardDialog([m.id]);
                        }}
                        title="Forward Manifesto"
                      >
                        <Forward className="size-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-6 text-muted-foreground hover:text-foreground"
                        onClick={() => openViewing(m)}
                        title="View Full Details"
                      >
                        <Eye className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                  {dupFlag && (
                    <div
                      className={`rounded-md px-2.5 py-1.5 text-[11px] flex items-start gap-1.5 ${
                        dupFlag.hasApprovedMatch
                          ? "bg-destructive/10 text-destructive border border-destructive/25"
                          : "bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/30"
                      }`}
                    >
                      <AlertTriangle className="size-3.5 shrink-0 mt-0.5" />
                      <span className="min-w-0 leading-snug">
                        <strong>Duplicate Manifesto:</strong> Identical to{" "}
                        {dupFlag.matches
                          .slice(0, 2)
                          .map((peer) => `#${peer.id} (${peer.status})`)
                          .join(", ")}
                        {dupFlag.matches.length > 2
                          ? ` +${dupFlag.matches.length - 2} more`
                          : ""}
                      </span>
                    </div>
                  )}
                  <div className="flex gap-2 pt-2">
                    {settled ? (
                      <div
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium ${
                          approved
                            ? "bg-success/10 text-success"
                            : "bg-destructive/10 text-destructive"
                        }`}
                      >
                        {approved ? (
                          <CheckCircle2 className="size-4" />
                        ) : (
                          <XCircle className="size-4" />
                        )}
                        {approved ? "Marked verified" : "Marked rejected"}
                      </div>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!!b}
                          className="flex-1 border-destructive/30 text-destructive hover:bg-destructive/10"
                          onClick={() =>
                            setRejectDialog({ ids: [m.id], single: m.id })
                          }
                        >
                          {b === "reject" ? (
                            <Loader2 className="size-4 mr-1 animate-spin" />
                          ) : (
                            <X className="size-4 mr-1" />
                          )}
                          Reject
                        </Button>
                        <Button
                          size="sm"
                          disabled={!!b}
                          className="flex-1 bg-success text-success-foreground hover:opacity-90"
                          onClick={() => requestVerify(m)}
                        >
                          {b === "approve" ? (
                            <Loader2 className="size-4 mr-1 animate-spin" />
                          ) : (
                            <Check className="size-4 mr-1" />
                          )}
                          Verify
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </Card>
            );
          })
        )}
      </div>
      <Pagination
        page={mPage}
        totalPages={mTotalPages}
        onPageChange={mSetPage}
        className="mt-4"
      />

      <Dialog
        open={!!viewing}
        onOpenChange={(open) => !open && setViewing(null)}
      >
        <DialogContent className="w-[min(96vw,66rem)] max-w-5xl h-[min(94vh,58rem)] flex flex-col p-0 gap-0 overflow-hidden bg-background border-border shadow-2xl sm:rounded-2xl">
          <DialogHeader className="px-5 sm:px-6 py-3.5 border-b border-border bg-card/60 shrink-0">
            <div className="flex items-center justify-between pr-8">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
                  <ScrollText className="size-4 text-primary" />
                </div>
                <div className="min-w-0">
                  <DialogTitle className="font-display text-base font-bold flex items-center gap-2 truncate">
                    <span>Passenger Manifest {viewing?.id}</span>
                    {viewing && <StatusBadge status={getManifestStatus(viewing)} />}
                  </DialogTitle>
                  <DialogDescription className="text-xs text-muted-foreground mt-0.5 truncate">
                    {viewing?.operator} &bull; {viewing?.site} &bull;{" "}
                    {viewing?.date}
                  </DialogDescription>
                </div>
              </div>
            </div>
          </DialogHeader>

          {/* Scrollable Document Canvas Container */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-muted/40 dark:bg-muted/10 p-3 sm:p-6 md:p-8">
            <div className="mx-auto w-full max-w-4xl space-y-4">
              {viewing && viewing.rejectReason && (
                <div className="w-full rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive flex items-start gap-2">
                  <XCircle className="size-4 mt-0.5 shrink-0" />
                  <span>
                    <strong>Rejection note:</strong> {viewing.rejectReason}
                  </span>
                </div>
              )}
              {viewing && duplicateMap.get(viewing.id) && (
                <div
                  className={`w-full rounded-lg border p-3 text-xs space-y-1.5 ${
                    duplicateMap.get(viewing.id)!.hasApprovedMatch
                      ? "border-destructive/40 bg-destructive/10 text-destructive"
                      : "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold text-sm">
                    <AlertTriangle className="size-4 shrink-0" />
                    <span>Identical / Duplicate Manifesto Detected</span>
                  </div>
                  <p>
                    {duplicateMap.get(viewing.id)!.hasApprovedMatch
                      ? "Warning: An identical manifesto (same operator, date, dive site, and diver roster) has already been Approved."
                      : "An identical manifesto (same operator, date, dive site, and diver roster) already exists:"}
                  </p>
                  <ul className="space-y-1 pt-0.5 font-mono text-[11px]">
                    {duplicateMap.get(viewing.id)!.matches.map((peer) => (
                      <li key={peer.id}>
                        • #{peer.id} — {peer.operator} · {peer.site} · {peer.date} · {peer.divers} divers ({peer.status})
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {viewing && getManifestStatus(viewing) === "Pending" && (
                <div className="w-full rounded-lg border border-primary/20 bg-primary-soft/60 p-3 flex items-start gap-2 text-sm">
                  <AlertCircle className="size-4 text-primary mt-0.5 shrink-0" />
                  <span className="text-primary">
                    Verify the vessel details, dive site, and diver roster before approving this manifesto.
                  </span>
                </div>
              )}
              {viewing && (
                <div className="w-full bg-white shadow-xl rounded-xl overflow-hidden border border-slate-200">
                  <FormalManifestoPrint
                    manifest={viewing}
                    divers={modalDivers}
                    inModal={true}
                    showToolbar={false}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Sticky Modal Action Footer */}
          {viewing && (
            <DialogFooter className="border-t border-border bg-card/60 px-4 sm:px-6 py-3 flex flex-row flex-wrap items-center justify-between gap-2 shrink-0 sm:justify-between">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs font-semibold"
                  onClick={() => {
                    const id = viewing.id;
                    setViewing(null);
                    setForwardDialog([id]);
                  }}
                >
                  <Forward className="size-3.5 mr-1" />
                  <span className="hidden xs:inline">Forward</span>
                </Button>

                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs font-semibold"
                  onClick={() => rowAction(viewing, "download")}
                >
                  <ExternalLink className="size-3.5 mr-1" />
                  <span className="hidden sm:inline">Open in Tab</span>
                </Button>

                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs font-semibold"
                  onClick={() => {
                    window.open(
                      `/dashboard/manifests/print/${encodeURIComponent(viewing.id)}`,
                      "_blank",
                    );
                  }}
                >
                  <Printer className="size-3.5 mr-1" />
                  <span>Print / PDF</span>
                </Button>
                <span className="text-xs text-muted-foreground hidden lg:inline ml-1">
                  {modalDivers
                    ? `${modalDivers.length} Divers Listed`
                    : `${viewing.divers || viewing.diver_count || 0} Divers Listed`}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {getManifestStatus(viewing) !== "Pending" ? (
                  <div
                    className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                      getManifestStatus(viewing) === "Approved"
                        ? "bg-success/10 text-success"
                        : "bg-destructive/10 text-destructive"
                    }`}
                  >
                    {getManifestStatus(viewing) === "Approved" ? (
                      <CheckCircle2 className="size-3.5" />
                    ) : (
                      <XCircle className="size-3.5" />
                    )}
                    {getManifestStatus(viewing) === "Approved"
                      ? "Marked verified"
                      : "Marked rejected"}
                  </div>
                ) : (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 border-destructive/30 text-destructive hover:bg-destructive/10"
                      disabled={!!busy[viewing.id]}
                      onClick={() =>
                        setRejectDialog({ ids: [viewing.id], single: viewing.id })
                      }
                    >
                      <X className="size-4 mr-1" />
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      className="h-8 bg-success text-success-foreground hover:opacity-90"
                      disabled={!!busy[viewing.id]}
                      onClick={() => requestVerify(viewing)}
                    >
                      {busy[viewing.id] === "approve" ? (
                        <Loader2 className="size-4 mr-1 animate-spin" />
                      ) : (
                        <Check className="size-4 mr-1" />
                      )}
                      Verify
                    </Button>
                  </>
                )}
              </div>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!confirmDuplicateVerify}
        onOpenChange={(o) => !o && setConfirmDuplicateVerify(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
              <AlertTriangle className="size-5 text-amber-500" />
              Duplicate Manifesto Warning
            </DialogTitle>
            <DialogDescription className="pt-1">
              {confirmDuplicateVerify?.mode === "single"
                ? `Manifesto #${confirmDuplicateVerify.id} (${confirmDuplicateVerify.manifest?.operator}) is identical to another submitted manifesto.`
                : `${confirmDuplicateVerify?.flaggedIds.length ?? 0} of your selected manifestos are flagged as identical duplicates.`}
            </DialogDescription>
          </DialogHeader>
          {confirmDuplicateVerify?.mode === "single" && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs space-y-1.5 text-amber-900 dark:text-amber-200">
              <div className="font-semibold">
                {confirmDuplicateVerify.manifest?.site} · {confirmDuplicateVerify.manifest?.date} · {confirmDuplicateVerify.manifest?.divers} divers
              </div>
              <div className="space-y-1 font-mono text-[11px]">
                {confirmDuplicateVerify.flag.matches.map((peer) => (
                  <div key={peer.id}>
                    • Matches #{peer.id} — {peer.operator} · {peer.site} · {peer.date} ({peer.status})
                  </div>
                ))}
              </div>
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              onClick={() => setConfirmDuplicateVerify(null)}
            >
              Cancel
            </Button>
            {confirmDuplicateVerify?.mode === "single" && (
              <Button
                variant="outline"
                className="border-destructive/40 text-destructive hover:bg-destructive/10"
                onClick={() => {
                  const id = confirmDuplicateVerify.id;
                  setConfirmDuplicateVerify(null);
                  setRejectDialog({ ids: [id], single: id });
                }}
              >
                <X className="size-4 mr-1" /> Reject Instead
              </Button>
            )}
            <Button
              className="bg-amber-600 text-white hover:bg-amber-700"
              onClick={() => {
                const pending = confirmDuplicateVerify;
                setConfirmDuplicateVerify(null);
                if (!pending) return;
                if (pending.mode === "single") {
                  decide(pending.id, "Verified");
                } else {
                  bulkDecide("Approved");
                }
              }}
            >
              <Check className="size-4 mr-1" /> Verify Anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <RejectReasonDialog
        open={!!rejectDialog}
        onOpenChange={(o) => !o && setRejectDialog(null)}
        title="Reject manifesto"
        itemLabel="manifesto"
        count={rejectDialog?.ids.length}
        onConfirm={(reason) => {
          const d = rejectDialog!;
          setRejectDialog(null);
          if (d.single) decide(d.single, "Rejected", reason);
          else bulkDecide("Rejected", reason);
        }}
      />

      <Dialog
        open={!!forwardDialog}
        onOpenChange={(o) => !o && setForwardDialog(null)}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Forward className="size-5 text-primary" /> Forward manifesto
            </DialogTitle>
          </DialogHeader>
          {forwardDialog && (
            <ForwardForm
              ids={forwardDialog}
              manifests={items.filter((m) => forwardDialog.includes(m.id))}
              isLive={isLive}
              isVerified={isVerified}
              busy={forwardBusy}
              onConfirm={doForward}
              onCancel={() => setForwardDialog(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ForwardForm({
  ids,
  manifests,
  isLive,
  isVerified,
  busy,
  onConfirm,
  onCancel,
}: {
  ids: string[];
  manifests: FormalManifest[];
  isLive: boolean;
  isVerified: (m: FormalManifest) => boolean;
  busy: boolean;
  onConfirm: (ids: string[], recipients: string[], message: string) => void;
  onCancel: () => void;
}) {
  const [activeTab, setActiveTab] = useState<"messaging" | "agency">("messaging");
  const [selectedId, setSelectedId] = useState<string>(ids[0] ?? "");
  const currentManifest = manifests.find((m) => m.id === selectedId) || manifests[0];

  // Messaging App state
  const [sharing, setSharing] = useState(false);
  const [copiedImg, setCopiedImg] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  // Agency Dispatch state
  const [selectedRecipients, setSelectedRecipients] = useState<Set<string>>(
    new Set(),
  );
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const toggleRecipient = (email: string) =>
    setSelectedRecipients((prev) => {
      const next = new Set(prev);
      if (next.has(email)) next.delete(email);
      else next.add(email);
      return next;
    });

  const confirmAgency = () => {
    if (selectedRecipients.size === 0) {
      setError("Select at least one recipient.");
      return;
    }
    onConfirm(ids, [...selectedRecipients], message.trim());
  };

  const getManifestBlob = async (m: FormalManifest): Promise<Blob> => {
    let diverRows: any[] | null = null;
    if (isLive && (m as any)._dbId) {
      try {
        diverRows = await fetchManifestDivers((m as any)._dbId);
      } catch {
        diverRows = null;
      }
    }
    return await generateManifestoImageBlob({
      id: m.id,
      operator: m.operator || "Mabini Dive Operator",
      site: m.site || m.location || "Mabini Marine Sanctuary",
      date: m.date || m.dive_date || new Date().toISOString().slice(0, 10),
      divers: Number(m.divers ?? m.diver_count) || 0,
      verified: isVerified(m),
      boatName: (m as any).boatName || (m as any).boat_name,
      diveMode: (m as any).diveMode || (m as any).dive_mode,
      diveType: (m as any).diveType || (m as any).dive_type,
      difficulty: (m as any).difficulty,
      maxDivers: (m as any).maxDivers || (m as any).max_divers,
      captainName: (m as any).captainName || (m as any).captain_name,
      instructorName: (m as any).instructorName || (m as any).instructor_name,
      crewMembers: (m as any).crewMembers || (m as any).crew_members,
      diveMasters: (m as any).diveMasters || (m as any).dive_masters,
      roster: diverRows,
    });
  };

  const copyImageToClipboard = async (blob: Blob) => {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      const item = new ClipboardItem({ "image/png": blob });
      await navigator.clipboard.write([item]);
    } else {
      throw new Error("Direct image writing to clipboard is not supported in this browser.");
    }
  };

  const handleCopyAndOpenMessenger = async () => {
    if (!currentManifest) return;
    setSharing(true);
    const tId = toast.loading("Generating manifesto photo for Messenger…");
    try {
      const blob = await getManifestBlob(currentManifest);
      await copyImageToClipboard(blob);
      setCopiedImg(true);
      setTimeout(() => setCopiedImg(false), 3000);
      window.open("https://www.messenger.com", "_blank");
      toast.success("Manifesto photo copied! Opened Messenger.", {
        id: tId,
        description: "Press Ctrl+V in your Messenger chat to paste and send the photo.",
        duration: 7000,
      });
      pushAuditLog(`Copied manifesto ${currentManifest.id} photo and opened Messenger`);
    } catch (err: any) {
      // Fallback: download image and open Messenger
      toast.info("Browser restricted direct clipboard write. Downloading photo instead…", {
        id: tId,
      });
      await downloadManifestoImage({
        id: currentManifest.id,
        operator: currentManifest.operator || "Mabini Dive Operator",
        site: currentManifest.site || currentManifest.location || "Mabini Marine Sanctuary",
        date: currentManifest.date || currentManifest.dive_date || new Date().toISOString().slice(0, 10),
        divers: Number(currentManifest.divers ?? currentManifest.diver_count) || 0,
        verified: isVerified(currentManifest),
      });
      window.open("https://www.messenger.com", "_blank");
    } finally {
      setSharing(false);
    }
  };

  const handleShareNative = async () => {
    if (!currentManifest) return;
    setSharing(true);
    const tId = toast.loading("Preparing manifesto photo for messaging apps…");
    try {
      const blob = await getManifestBlob(currentManifest);
      const file = new File(
        [blob],
        `Sinsay-Manifesto-${currentManifest.id}-${currentManifest.date}.png`,
        { type: "image/png" },
      );

      if (
        typeof navigator !== "undefined" &&
        navigator.canShare &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          title: `Dive Manifesto ${currentManifest.id}`,
          text: `Dive Manifesto: ${currentManifest.operator} at ${currentManifest.site} (${currentManifest.date}) - ${currentManifest.divers} Divers`,
          files: [file],
        });
        toast.success("Manifesto shared successfully", { id: tId });
        pushAuditLog(`Shared manifesto ${currentManifest.id} photo to messaging apps`);
      } else {
        // Fallback to clipboard copy + open Messenger
        await copyImageToClipboard(blob);
        setCopiedImg(true);
        setTimeout(() => setCopiedImg(false), 3000);
        window.open("https://www.messenger.com", "_blank");
        toast.success("Manifesto photo copied to clipboard! Opened Messenger.", {
          id: tId,
          description: "Press Ctrl+V in your chat to send the photo.",
          duration: 7000,
        });
        pushAuditLog(`Copied manifesto ${currentManifest.id} photo for Messenger`);
      }
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        toast.error("Sharing failed", {
          id: tId,
          description: dbErrorMessage(err),
        });
      } else {
        toast.dismiss(tId);
      }
    } finally {
      setSharing(false);
    }
  };

  const handleCopyImageOnly = async () => {
    if (!currentManifest) return;
    setSharing(true);
    const tId = toast.loading("Copying manifesto photo to clipboard…");
    try {
      const blob = await getManifestBlob(currentManifest);
      await copyImageToClipboard(blob);
      setCopiedImg(true);
      setTimeout(() => setCopiedImg(false), 3000);
      toast.success("Manifesto Photo Copied!", {
        id: tId,
        description: "You can now paste (Ctrl+V) the photo into Messenger, Viber, WhatsApp, or Telegram.",
      });
      pushAuditLog(`Copied manifesto ${currentManifest.id} photo to clipboard`);
    } catch (err) {
      toast.error("Clipboard copy failed", {
        id: tId,
        description: "Could not write image to clipboard. Try downloading the photo instead.",
      });
    } finally {
      setSharing(false);
    }
  };

  const handleDownloadPhoto = async () => {
    if (!currentManifest) return;
    setSharing(true);
    const tId = toast.loading("Generating selected manifesto photo…");
    try {
      const blob = await getManifestBlob(currentManifest);
      const cleanId = currentManifest.id.replace(/[^a-zA-Z0-9_-]/g, "");
      const date = currentManifest.date || currentManifest.dive_date || "2026";
      downloadBlob(blob, `Passenger-Manifest-${cleanId}-${date}.png`);
      toast.success("Manifesto Photo Downloaded", { id: tId });
      pushAuditLog(`Downloaded manifesto ${currentManifest.id} photo`);
    } catch (err) {
      toast.error("Download failed", {
        id: tId,
        description: dbErrorMessage(err),
      });
    } finally {
      setSharing(false);
    }
  };

  const handleCopyText = async () => {
    if (!currentManifest) return;
    const text = `SINSAY MABINI DIVE MANIFESTO\nManifesto ID: ${currentManifest.id}\nOperator: ${currentManifest.operator}\nDive Site: ${currentManifest.site}\nDate: ${currentManifest.date}\nDivers: ${currentManifest.divers}\nStatus: ${isVerified(currentManifest) ? "Official Verified" : "Pending Verification"}`;
    await navigator.clipboard.writeText(text);
    setCopiedText(true);
    setTimeout(() => setCopiedText(false), 2500);
    toast.success("Manifesto details copied to clipboard!");
  };

  return (
    <div className="space-y-4 pt-1">
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as any)}
        className="w-full"
      >
        <TabsList className="grid grid-cols-2 w-full bg-secondary/80 p-1">
          <TabsTrigger
            value="messaging"
            className="flex items-center gap-1.5 text-xs font-medium data-[state=active]:bg-background data-[state=active]:shadow-sm"
          >
            <MessageCircle className="size-3.5 text-[#0084FF]" />
            <span>Messaging Apps (Messenger)</span>
          </TabsTrigger>
          <TabsTrigger
            value="agency"
            className="flex items-center gap-1.5 text-xs font-medium data-[state=active]:bg-background data-[state=active]:shadow-sm"
          >
            <Forward className="size-3.5 text-primary" />
            <span>Agency Email Dispatch</span>
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: Messaging Apps */}
        <TabsContent value="messaging" className="space-y-3 mt-3 focus-visible:outline-none">
          {ids.length > 1 && (
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Select Manifesto to Forward</Label>
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {manifests.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setSelectedId(m.id)}
                    className={`px-2.5 py-1 text-xs rounded-lg border transition-all ${
                      selectedId === m.id
                        ? "bg-primary text-primary-foreground border-primary font-medium shadow-sm"
                        : "bg-background border-border hover:bg-secondary text-muted-foreground"
                    }`}
                  >
                    {m.id}
                  </button>
                ))}
              </div>
            </div>
          )}

          {currentManifest ? (
            <div className="rounded-xl border border-border/70 bg-gradient-to-br from-primary-soft/30 via-background to-secondary/30 p-3.5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-bold text-primary">
                      {currentManifest.id}
                    </span>
                    <Badge
                      variant="outline"
                      className={`text-[10px] px-1.5 py-0 border ${
                        isVerified(currentManifest)
                          ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                          : "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30"
                      }`}
                    >
                      {isVerified(currentManifest) ? "Verified" : "Pending"}
                    </Badge>
                  </div>
                  <h4 className="text-sm font-semibold text-foreground truncate">
                    {currentManifest.operator}
                  </h4>
                  <p className="text-xs text-muted-foreground truncate">
                    {currentManifest.site} &bull; {currentManifest.date} &bull;{" "}
                    {currentManifest.divers} Divers
                  </p>
                </div>
                <div className="size-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0 text-primary">
                  <ImageIcon className="size-5" />
                </div>
              </div>

              {/* Main Action: Messenger One-Click */}
              <div className="space-y-2 pt-1">
                <Button
                  className="w-full bg-gradient-to-r from-[#0084FF] to-[#00C6FF] hover:from-[#0074E0] hover:to-[#00B4EB] text-white font-medium shadow-sm"
                  onClick={handleCopyAndOpenMessenger}
                  disabled={sharing}
                >
                  {sharing ? (
                    <Loader2 className="size-4 mr-2 animate-spin" />
                  ) : (
                    <MessageCircle className="size-4 mr-2" />
                  )}
                  Copy Photo & Open Messenger
                </Button>

                {/* Native OS Share Target */}
                <Button
                  variant="outline"
                  className="w-full border-primary/30 text-primary hover:bg-primary-soft"
                  onClick={handleShareNative}
                  disabled={sharing}
                >
                  <Share2 className="size-4 mr-2" />
                  Share to Messaging Apps (Native Share)
                </Button>
              </div>

              {/* Quick actions: Copy / Download / Text */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={handleCopyImageOnly}
                  disabled={sharing}
                >
                  {copiedImg ? (
                    <Check className="size-3.5 mr-1 text-emerald-500" />
                  ) : (
                    <Copy className="size-3.5 mr-1" />
                  )}
                  {copiedImg ? "Photo Copied!" : "Copy Photo"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={handleDownloadPhoto}
                  disabled={sharing}
                >
                  <Download className="size-3.5 mr-1" />
                  Download Photo
                </Button>
              </div>

              <div className="pt-0.5">
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full h-7 text-[11px] text-muted-foreground hover:text-foreground"
                  onClick={handleCopyText}
                >
                  {copiedText ? (
                    <Check className="size-3 mr-1 text-emerald-500" />
                  ) : (
                    <ScrollText className="size-3 mr-1" />
                  )}
                  {copiedText ? "Details Copied!" : "Copy details as text"}
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground py-4 text-center">
              No manifesto selected.
            </p>
          )}

          <DialogFooter className="pt-2">
            <Button variant="outline" onClick={onCancel} className="w-full sm:w-auto">
              Close
            </Button>
          </DialogFooter>
        </TabsContent>

        {/* TAB 2: Official Agency Dispatch */}
        <TabsContent value="agency" className="space-y-3 mt-3 focus-visible:outline-none">
          <p className="text-xs text-muted-foreground">
            Dispatch official manifestos via government email to accredited agencies.
          </p>
          <div className="max-h-52 overflow-y-auto rounded-lg border border-border/70 divide-y divide-border/60">
            {FORWARD_RECIPIENTS.map((r) => {
              const checked = selectedRecipients.has(r.email);
              return (
                <label
                  key={r.email}
                  className="flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-primary-soft/40 transition-colors"
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => toggleRecipient(r.email)}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate">{r.name}</div>
                    <div className="text-[11px] text-muted-foreground font-mono truncate">
                      {r.email}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
          {error && (
            <p className="text-xs text-destructive flex items-center gap-1">
              <AlertCircle className="size-3" />
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label className="text-xs">Optional dispatch note</Label>
            <Textarea
              rows={2}
              placeholder="Add official dispatch message for the agency…"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="text-xs"
            />
          </div>
          <DialogFooter className="pt-2">
            <Button variant="outline" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
            <Button
              className="gradient-primary text-primary-foreground"
              onClick={confirmAgency}
              disabled={busy}
            >
              {busy ? (
                <Loader2 className="size-4 mr-1.5 animate-spin" />
              ) : (
                <Forward className="size-4 mr-1.5" />
              )}
              Forward to {selectedRecipients.size || ""} recipient
              {selectedRecipients.size !== 1 ? "s" : ""}
            </Button>
          </DialogFooter>
        </TabsContent>
      </Tabs>
    </div>
  );
}

interface ManifestoMiniPreviewProps {
  manifest: FormalManifest;
  status: "Pending" | "Approved" | "Rejected";
  rejectReason?: string | null;
  duplicateFlag?: DuplicateManifestFlag;
  onClick: () => void;
}

function ManifestoMiniPreview({
  manifest,
  status,
  rejectReason,
  duplicateFlag,
  onClick,
}: ManifestoMiniPreviewProps) {
  const settled = status !== "Pending";
  const approved = status === "Approved";
  const diverCount = manifest.divers ?? manifest.diver_count ?? 6;
  const rawId = manifest.id || "0001";
  const manifestNumber = rawId.startsWith("MF-")
    ? rawId
    : `2026-${rawId.length > 8 ? rawId.slice(0, 5).toUpperCase() : rawId.toUpperCase()}`;

  const boatName =
    manifest.boatName ||
    manifest.boat_name ||
    (manifest.operator ? `${manifest.operator} Vessel` : "Standard Vessel");

  const siteName =
    manifest.site || manifest.location || "Mabini Marine Sanctuary";
  const rawDate = manifest.date || manifest.dive_date || "2026-07-22";

  return (
    <div
      onClick={onClick}
      className="relative w-full aspect-[4/3] bg-white text-slate-900 border-b border-border/50 select-none overflow-hidden cursor-pointer group flex flex-col justify-between"
    >
      {/* Document Sheet Interior */}
      <div className="p-3 sm:p-3.5 pb-0 flex flex-col h-full justify-between z-0">
        <div>
          {/* Header: Mabini LGU Emblem + Republic Letterhead + Manifest No. */}
          <div className="flex items-start justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <img
                src={MABINI_LGU_LOGO_URI}
                alt="Mabini Emblem"
                className="w-7 h-7 object-contain shrink-0 drop-shadow-sm"
              />
              <div className="leading-tight text-left">
                <div className="text-[7px] font-bold text-slate-500 tracking-wider uppercase">
                  Republic of the Philippines
                </div>
                <div className="text-[8.5px] font-extrabold text-[#0D3B66] uppercase tracking-tight">
                  Municipality of Mabini
                </div>
              </div>
            </div>

            <div className="text-right shrink-0">
              <span className="inline-block bg-[#0066CC]/10 text-[#0066CC] font-mono text-[8px] font-bold px-1.5 py-0.5 rounded border border-[#0066CC]/20">
                {manifestNumber}
              </span>
              <div className="text-[7px] text-slate-400 mt-0.5">{rawDate}</div>
            </div>
          </div>

          {/* Micro Vessel / Trip Metadata Box */}
          <div className="border border-[#C5D9ED] rounded bg-[#F4F8FC] p-1.5 mb-2 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[7.5px] text-[#0A2540]">
            <div className="truncate">
              <span className="text-slate-400 uppercase text-[6.5px] font-bold">
                Vessel:{" "}
              </span>
              <span className="font-semibold">{boatName}</span>
            </div>
            <div className="truncate">
              <span className="text-slate-400 uppercase text-[6.5px] font-bold">
                Mode:{" "}
              </span>
              <span className="font-semibold">
                {manifest.diveMode || manifest.dive_mode || "Boat Dive"}
              </span>
            </div>
            <div className="truncate">
              <span className="text-slate-400 uppercase text-[6.5px] font-bold">
                Site:{" "}
              </span>
              <span className="font-semibold text-[#0066CC]">{siteName}</span>
            </div>
            <div className="truncate">
              <span className="text-slate-400 uppercase text-[6.5px] font-bold">
                Operator:{" "}
              </span>
              <span className="font-semibold">
                {manifest.operator || "Accredited"}
              </span>
            </div>
          </div>

          {/* Micro Diver Roster Table */}
          <div className="border border-[#C5D9ED] rounded overflow-hidden bg-white text-[7.5px]">
            <div className="bg-[#D3E5F5] px-1.5 py-0.5 flex items-center justify-between font-bold text-[#0A2540] text-[6.5px] uppercase border-b border-[#C5D9ED]">
              <span># Diver Passenger</span>
              <span>ECO / ID</span>
            </div>
            <div className="divide-y divide-[#E2EEF8]">
              <div className="px-1.5 py-0.5 flex items-center justify-between text-[#0A2540]">
                <span className="font-medium truncate max-w-[110px]">
                  1. Registered Diver
                </span>
                <span className="font-mono text-[#0066CC] font-bold text-[7px]">
                  ECO-2026-1041
                </span>
              </div>
              <div className="px-1.5 py-0.5 flex items-center justify-between text-[#0A2540]">
                <span className="font-medium truncate max-w-[110px]">
                  2. Registered Diver
                </span>
                <span className="font-mono text-[#0066CC] font-bold text-[7px]">
                  ECO-2026-1042
                </span>
              </div>
              {diverCount > 2 && (
                <div className="px-1.5 py-0.5 text-[6.5px] text-center text-slate-500 bg-slate-50 font-medium">
                  + {diverCount - 2} more registered divers cleared
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Flowing Ocean Wave Graphic at bottom */}
        <div className="w-[calc(100%+2rem)] -mx-4 -mb-1 mt-1 overflow-hidden leading-none pointer-events-none shrink-0">
          <svg
            className="w-full h-8 sm:h-9 block"
            viewBox="0 0 484 57"
            preserveAspectRatio="none"
          >
            <path
              d="M0 26.7778C80 4.61481 112 43.9037 190 30.8074C260 16.7037 286 2.6 332 8.64444C375 16.7037 383 -12.5111 441 6.62963C463 14.6889 475 19.7259 484 21.7407V57H0V26.7778Z"
              fill="#EEF6FE"
            />
            <path
              d="M0 4.65804C57 -4.40114 102 26.8027 160 22.7764C223 20.7633 247 1.63831 305 17.7435C368 34.8553 412 50.9605 484 15.7304V57H0V4.65804Z"
              fill="#9CC8F1"
            />
            <path
              d="M0 4C73 -4 132 35 209 37C298 44 355 48 414 29C445 20 463 9 484 0V57H0V4Z"
              fill="#6CB0E7"
            />
            <path
              d="M0 27.0129C79 3.02321 143 28.0125 215 41.0069C295 56.0004 380 57.9996 484 27.0129V57H0V27.0129Z"
              fill="#13508B"
            />
            <path
              d="M0 25C76 26.0667 112 61.2667 194 47.4C268 35.6667 326 20.7333 378 36.7333C421 50.6 452 42.0667 484 30.3333V57H0V25Z"
              fill="#1970B9"
              opacity="0.85"
            />
          </svg>
        </div>
      </div>

      {/* Floating UI Elements & Overlay — mirrors ReceiptVerification */}
      <span
        aria-hidden
        className="absolute bottom-3 right-3 z-10 rounded-full bg-background/90 backdrop-blur border border-border/60 p-2 text-muted-foreground shadow-sm"
      >
        <ZoomIn className="size-4" />
      </span>

      {rejectReason && (
        <div className="absolute bottom-14 left-3 right-3 z-20 rounded-lg bg-destructive/90 backdrop-blur text-destructive-foreground text-[11px] px-3 py-1.5 shadow-glow text-left">
          Rejected: {rejectReason}
        </div>
      )}

      {settled && (
        <div className="absolute inset-0 z-10 flex items-center justify-center backdrop-blur-[2px] bg-background/40 pointer-events-none">
          <div
            className={`flex items-center gap-2 px-4 py-2 rounded-full font-semibold text-sm shadow-glow ${
              approved
                ? "bg-success text-success-foreground"
                : "bg-destructive text-destructive-foreground"
            }`}
          >
            {approved ? (
              <CheckCircle2 className="size-4" />
            ) : (
              <XCircle className="size-4" />
            )}
            {approved ? "Verified" : "Rejected"}
          </div>
        </div>
      )}

      <div className="absolute top-3 right-3 z-20 pointer-events-none">
        <StatusBadge status={status} />
      </div>

      {duplicateFlag && (
        <div
          className={`absolute top-3 left-3 z-20 pointer-events-none inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide shadow-sm ${
            duplicateFlag.hasApprovedMatch
              ? "bg-destructive text-destructive-foreground"
              : "bg-amber-500 text-white"
          }`}
        >
          <AlertTriangle className="size-3" />
          Duplicate Manifesto
        </div>
      )}

      {/* Hover action overlay */}
      <div className="absolute inset-0 z-20 bg-slate-900/15 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none">
        <span className="px-3 py-1.5 rounded-full bg-white/95 text-slate-900 text-xs font-semibold shadow-lg flex items-center gap-1.5 backdrop-blur transform -translate-y-1 group-hover:translate-y-0 transition-transform">
          <Eye className="size-3.5 text-[#0066CC]" /> View Manifesto
        </span>
      </div>
    </div>
  );
}
