"use client";
import { apiPath } from "sanapp-common-ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, Clock, FileText, Headphones, History, Loader2, MessageSquare, Paperclip, Pencil, Search, Trash2 } from "lucide-react";
import { BookingCommentsDialog } from "./BookingCommentsDialog";
import { eventLabel } from "@/lib/labels";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "./DatePicker";
import { CancelBookingModal } from "./CancelBookingModal";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fmtDuration, fmtIstDateTime, fmtMin, fmtSlotRange, slotDurationMin } from "@/lib/ist";

export type MyBooking = {
  id: string;
  code: string;
  batchId: string | null;
  type: "SELF" | "ON_BEHALF" | "LONG";
  status: "CONFIRMED" | "CANCELLED" | "PENDING_APPROVAL" | "REJECTED";
  date: string;
  endDate: string;
  startMin: number;
  endMin: number;
  purpose: string | null;
  isPublicPurpose?: boolean;
  pdf: boolean;
  isPublicAttachment?: boolean;
  needAvSupport?: boolean;
  cancelledAt: string | null;
  cancelReason: string | null;
  cancelledBy: { id: string; username: string; name: string; primaryRole?: string | null } | null;
  /** Approval workflow — set on facilities that require an approval. */
  approvalRequestedAt?: string | null;
  decidedAt?: string | null;
  decidedBy?: string | null;
  decisionNote?: string | null;
  decisionFileName?: string | null;
  decisionFileSize?: number | null;
  commentCount?: number;
  facility: { id: string; name: string; building: { id: string; name: string } };
  user?: { id: string; username: string; name: string; primaryRole?: string | null };
  forUser: { id: string; username: string; name: string; primaryRole?: string | null } | null;
};

const TYPE_BADGE: Record<MyBooking["type"], { label: string; cls: string }> = {
  SELF: { label: "Self", cls: "bg-primary/15 text-primary border-primary/30" },
  ON_BEHALF: { label: "Blocked for someone", cls: "bg-amber-100 text-amber-800 border-amber-300" },
  LONG: { label: "Long block", cls: "bg-red-100 text-red-800 border-red-300" },
};

const PAGE_SIZES = [10, 20, 50, 100];

/** A "booking" = one submission. Slots share a batchId (backfilled to the
 *  slot's own id for pre-batch rows, so each is its own booking). */
type BookingGroup = {
  key: string;
  slots: MyBooking[];
};

export function MyBookingsClient({ today, canEdit }: { today: string; canEdit: boolean }) {
  const [bookings, setBookings] = useState<MyBooking[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("upcoming");
  const [view, setView] = useState<"slots" | "bookings">("bookings");
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cancelTargetIds, setCancelTargetIds] = useState<string[] | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [historyCode, setHistoryCode] = useState<string | null>(null);
  const [commentTarget, setCommentTarget] = useState<{ id: string; title: string } | null>(null);

  // Debounce the search box so we don't hit the API on every keystroke.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(q.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [q]);

  const buildUrl = useCallback(() => {
    const p = new URLSearchParams({ mine: "1" });
    if (debouncedQ) p.set("q", debouncedQ);
    if (dateFrom) p.set("dateFrom", dateFrom);
    if (dateTo) p.set("dateTo", dateTo);
    return apiPath(`/api/bookings?${p.toString()}`);
  }, [debouncedQ, dateFrom, dateTo]);

  const load = useCallback(async () => {
    try {
      const res = await fetch(buildUrl(), { cache: "no-store" });
      if (!res.ok) throw new Error("Could not load bookings");
      const data = await res.json();
      setBookings(data.bookings);
      setSelected(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load bookings");
    }
  }, [buildUrl]);

  useEffect(() => {
    void load();
  }, [load]);

  // Upcoming = still holding a slot in the future: a confirmed booking, or a
  // request waiting for an approval (its end is today or later).
  const upcoming = useMemo(
    () =>
      (bookings ?? []).filter(
        (b) => (b.status === "CONFIRMED" || b.status === "PENDING_APPROVAL") && b.endDate >= today
      ),
    [bookings, today]
  );
  const history = useMemo(
    () => (bookings ?? []).filter((b) => !upcoming.includes(b)),
    [bookings, upcoming]
  );

  const groups = useMemo(() => {
    const map = new Map<string, MyBooking[]>();
    for (const b of (tab === "upcoming" ? upcoming : history)) {
      const key = b.batchId ?? b.id;
      const arr = map.get(key) ?? [];
      arr.push(b);
      map.set(key, arr);
    }
    return [...map.values()]
      .map((slots) => ({ key: slots[0].batchId ?? slots[0].id, slots }))
      .sort((a, b) => (a.slots[0].date < b.slots[0].date ? -1 : 1));
  }, [tab, upcoming, history]);

  // Paginate the current view: bookings view counts groups, slots view counts slots.
  const tabSlots = tab === "upcoming" ? upcoming : history;
  const pagedGroups = useMemo(() => {
    const start = (page - 1) * pageSize;
    return groups.slice(start, start + pageSize);
  }, [groups, page, pageSize]);
  const pagedSlots = useMemo(() => {
    const start = (page - 1) * pageSize;
    return tabSlots.slice(start, start + pageSize);
  }, [tabSlots, page, pageSize]);
  const total = view === "bookings" ? groups.length : tabSlots.length;

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  function requestCancel(ids: string[]) {
    if (ids.length === 0) return;
    setCancelTargetIds(ids);
  }

  async function handleConfirmCancel(reason: string) {
    if (!cancelTargetIds || cancelTargetIds.length === 0) return;
    setCancelBusy(true);
    try {
      const res = await fetch(
        apiPath(`/api/bookings?id=${cancelTargetIds.join(",")}&reason=${encodeURIComponent(reason)}`),
        { method: "DELETE" }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not cancel");
      setSelected(new Set());
      setCancelTargetIds(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel");
    } finally {
      setCancelBusy(false);
    }
  }

  // Which slots are cancellable (confirmed + not started). Used by select-all.
  const cancellableSlotIds = useMemo(() => {
    const pool = view === "bookings"
      ? pagedGroups.flatMap((g) => g.slots)
      : pagedSlots;
    return pool
      .filter(
        (b) => (b.status === "CONFIRMED" || b.status === "PENDING_APPROVAL") && b.endDate >= today
      )
      .map((b) => b.id);
  }, [view, pagedGroups, pagedSlots, today]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected((prev) =>
      prev.size === cancellableSlotIds.length && cancellableSlotIds.length > 0
        ? new Set()
        : new Set(cancellableSlotIds)
    );
  }

  if (error) return <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>;
  if (!bookings) {
    return (
      <p className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading your bookings…
      </p>
    );
  }

  return (
    <div className="grid gap-5">
      {/* Tabs + view toggle + bulk cancel */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onValueChange={(v) => { setTab(v); setPage(1); }}>
          <TabsList>
            <TabsTrigger value="upcoming">Upcoming ({upcoming.length})</TabsTrigger>
            <TabsTrigger value="history">History ({history.length})</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-2">
          <Tabs value={view} onValueChange={(v) => { setView(v as "slots" | "bookings"); setPage(1); }}>
            <TabsList>
              <TabsTrigger value="bookings">Bookings ({groups.length})</TabsTrigger>
              <TabsTrigger value="slots">Slots ({tabSlots.length})</TabsTrigger>
            </TabsList>
          </Tabs>
          {selected.size > 0 && (
            <Button variant="destructive" size="sm" onClick={() => requestCancel([...selected])}>
              <Trash2 className="h-3.5 w-3.5" /> Cancel selected ({selected.size})
            </Button>
          )}
        </div>
      </div>

      {/* Filters: search + from/to dates */}
      <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_auto_auto]">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-8"
            placeholder="Search facility, building, purpose, user…"
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="grid gap-1">
            <Label className="text-xs text-muted-foreground">From date</Label>
            <DatePicker value={dateFrom} onChange={(v) => { setDateFrom(v); setPage(1); }} placeholder="Any date" clearable />
          </div>
          <div className="grid gap-1">
            <Label className="text-xs text-muted-foreground">To date</Label>
            <DatePicker value={dateTo} onChange={(v) => { setDateTo(v); setPage(1); }} placeholder="Any date" clearable />
          </div>
        </div>
      </div>

      {total === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center text-muted-foreground">
          {tab === "upcoming" ? "No upcoming bookings." : "No past or cancelled bookings yet."}
        </div>
      ) : (
        <div className="grid gap-3">
          <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
            <Checkbox
              checked={selected.size === cancellableSlotIds.length && cancellableSlotIds.length > 0}
              onCheckedChange={() => toggleAll()}
              disabled={cancellableSlotIds.length === 0}
            />
            Select all ({cancellableSlotIds.length} cancellable) — cancel several at once
          </div>

          {view === "bookings"
            ? pagedGroups.map((g) => (
                <BookingGroupCard
                  key={g.key}
                  group={g}
                  tab={tab}
                  today={today}
                  canEdit={canEdit}
                  selected={selected}
                  onToggle={toggle}
                  onCancel={(id) => requestCancel([id])}
                  onHistory={(code) => setHistoryCode(code)}
                  onComments={(id, title) => setCommentTarget({ id, title })}
                />
              ))
            : pagedSlots.map((b) => (
                <SlotCard
                  key={b.id}
                  b={b}
                  tab={tab}
                  today={today}
                  canEdit={canEdit}
                  selected={selected}
                  onToggle={toggle}
                  onCancel={(id) => requestCancel([id])}
                  onHistory={(code) => setHistoryCode(code)}
                  onComments={(id, title) => setCommentTarget({ id, title })}
                />
              ))}
        </div>
      )}

      {/* Pagination */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>
            Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
            {view === "bookings" ? " bookings" : " slots"}
          </span>
          <Select
            value={String(pageSize)}
            onValueChange={(v) => { setPageSize(Number(v)); setPage(1); }}
          >
            <SelectTrigger className="h-8 w-[110px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_SIZES.map((n) => (
                <SelectItem key={n} value={String(n)}>{n} / page</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">
            Page {page} of {totalPages}
          </span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      </div>

      {/* Booking history dialog (created / edited / cancelled) */}
      <BookingHistoryDialog
        code={historyCode}
        onClose={() => setHistoryCode(null)}
      />

      {/* Comments & decision attachments */}
      <BookingCommentsDialog
        bookingId={commentTarget?.id ?? null}
        title={commentTarget?.title}
        onClose={() => setCommentTarget(null)}
        onChanged={() => void load()}
      />

      {/* Cancel Confirmation Modal */}
      <CancelBookingModal
        open={cancelTargetIds !== null}
        onOpenChange={(open) => {
          if (!open) setCancelTargetIds(null);
        }}
        count={cancelTargetIds?.length ?? 0}
        onConfirm={handleConfirmCancel}
        busy={cancelBusy}
      />
    </div>
  );
}

/* ------------------------- one booking (grouped) card ------------------------- */

function BookingGroupCard({
  group,
  tab,
  today,
  canEdit,
  selected,
  onToggle,
  onCancel,
  onHistory,
  onComments,
}: {
  group: BookingGroup;
  tab: string;
  today: string;
  canEdit: boolean;
  selected: Set<string>;
  onToggle: (id: string) => void;
  onCancel: (id: string) => void;
  onHistory: (code: string) => void;
  onComments: (id: string, title: string) => void;
}) {
  const first = group.slots[0];
  const totalMin = group.slots.reduce((acc, b) => acc + slotDurationMin(b.date, b.startMin, b.endDate, b.endMin), 0);
  const confirmedCount = group.slots.filter((b) => b.status === "CONFIRMED").length;
  const pendingCount = group.slots.filter((b) => b.status === "PENDING_APPROVAL").length;
  const cancellable = group.slots.filter(
    (b) => (b.status === "CONFIRMED" || b.status === "PENDING_APPROVAL") && b.endDate >= today
  );
  const allCancelled = confirmedCount === 0 && pendingCount === 0;

  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{first.facility.building.name}</span>
            <span className="text-muted-foreground">/</span>
            <span className="font-medium">{first.facility.name}</span>
            <Badge variant="secondary">{group.slots.length} slot{group.slots.length === 1 ? "" : "s"}</Badge>
            {pendingCount > 0 ? (
              <Badge variant="outline" className="border-amber-400 bg-amber-100 text-amber-900 gap-1">
                <Clock className="h-3 w-3" />
                {pendingCount} awaiting approval
              </Badge>
            ) : (
              <Badge variant="outline">
                {allCancelled ? "Cancelled" : `${confirmedCount} confirmed`}
              </Badge>
            )}
            {first.forUser && (
              <Badge variant="outline" className="bg-amber-100 text-amber-800 border-amber-300">
                Blocked for {first.forUser.name}
              </Badge>
            )}
            <button
              type="button"
              className="rounded border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary hover:bg-muted"
              title="View this booking's history (created / edited / cancelled)"
              onClick={() => onHistory(first.code)}
            >
              ID {first.code}
            </button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              title="Booking history"
              onClick={() => onHistory(first.code)}
            >
              <History className="h-3.5 w-3.5" />
            </Button>
            {(first.decidedAt || first.decisionFileName || (first.commentCount ?? 0) > 0) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
                onClick={() => onComments(first.id, `${first.facility.name} (${first.code})`)}
              >
                <MessageSquare className="h-3 w-3" />
                Comments &amp; Files
                {(first.commentCount ?? 0) > 0 ? ` (${first.commentCount})` : ""}
              </Button>
            )}
            {first.decisionFileName && (
              <a
                href={apiPath(`/api/bookings/${first.id}/decision-file`)}
                className="inline-flex items-center gap-1 rounded border bg-muted/40 px-2 py-0.5 text-xs font-medium text-primary hover:bg-muted"
              >
                <Paperclip className="h-3 w-3" />
                {first.decisionFileName}
              </a>
            )}
          </div>

          <div className="mt-2 flex flex-col gap-1.5">
            {group.slots.map((b) => {
              const dur = slotDurationMin(b.date, b.startMin, b.endDate, b.endMin);
              const badge = TYPE_BADGE[b.type];
              return (
                <div key={b.id} className="flex flex-wrap items-center gap-2 rounded-md bg-muted/40 px-2.5 py-1.5">
                  <div className="flex items-center gap-1.5 text-sm font-medium">
                    <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
                    {fmtSlotRange(b.date, b.startMin, b.endDate, b.endMin)}
                    <span className="text-xs text-muted-foreground font-semibold">
                      · {fmtDuration(dur)}
                    </span>
                  </div>
                  <Badge variant="outline" className={badge.cls}>{badge.label}</Badge>
                  {b.needAvSupport && (
                    <Badge variant="outline" className="border-amber-400 bg-amber-100 text-amber-900 gap-1 text-[11px]">
                      <Headphones className="h-3 w-3 text-amber-700" /> AV Support
                    </Badge>
                  )}
                  {b.status === "PENDING_APPROVAL" && (
                    <Badge
                      variant="outline"
                      className="border-amber-400 bg-amber-100 text-amber-900 gap-1 text-[11px]"
                    >
                      <Clock className="h-3 w-3" /> Awaiting approval
                    </Badge>
                  )}
                  {b.status === "REJECTED" && (
                    <Badge variant="outline" className="border-red-300 bg-red-100 text-red-800 text-[11px]">
                      Declined{b.decisionNote ? ` — “${b.decisionNote}”` : ""}
                    </Badge>
                  )}
                  {b.status === "CANCELLED" && (
                    <Badge variant="secondary" className="gap-1">
                      Cancelled{b.cancelledBy ? ` by ${b.cancelledBy.name}` : ""}
                      {b.cancelReason ? ` — “${b.cancelReason}”` : ""}
                    </Badge>
                  )}
                  <span className="ml-auto flex items-center gap-1.5">
                    {b.pdf && (
                      <Button variant="outline" size="icon" className="h-7 w-7" asChild title="Download attachment">
                        <a href={apiPath(`/api/bookings/${b.id}/pdf`)} target="_blank" rel="noreferrer">
                          <FileText className="h-3.5 w-3.5" />
                        </a>
                      </Button>
                    )}
                    {tab === "upcoming" && (
                      <Checkbox
                        checked={selected.has(b.id)}
                        onCheckedChange={() => onToggle(b.id)}
                        disabled={
                          (b.status !== "CONFIRMED" && b.status !== "PENDING_APPROVAL") ||
                          b.endDate < today
                        }
                        aria-label={`Select ${b.facility.name} slot ${fmtSlotRange(b.date, b.startMin, b.endDate, b.endMin)}`}
                      />
                    )}
                    {cancellable.some((c) => c.id === b.id) && canEdit && !b.decidedAt && (
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-7 w-7"
                        title="Edit this slot on the booking calendar"
                        asChild
                      >
                        <a href={apiPath(`/bookings/${b.facility.id}?edit=${b.id}`)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </a>
                      </Button>
                    )}
                    {cancellable.some((c) => c.id === b.id) && (
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-7 w-7 text-red-600 hover:text-red-700"
                        title="Cancel this slot"
                        onClick={() => onCancel(b.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>

          {first.purpose && <p className="mt-2 text-sm">{first.purpose}</p>}
          <p className="mt-1 text-xs text-muted-foreground">
            Total {totalMin < 60 ? `${totalMin} min` : `${(totalMin / 60).toFixed(totalMin % 60 ? 1 : 0)} h`} across {group.slots.length} slot{group.slots.length === 1 ? "" : "s"}
            {allCancelled && first.cancelledAt ? ` · cancelled ${fmtIstDateTime(first.cancelledAt)}` : ""}
          </p>
        </div>
      </div>
    </Card>
  );
}

/* ----------------------------- one slot card ----------------------------- */

function SlotCard({
  b,
  tab,
  today,
  canEdit,
  selected,
  onToggle,
  onCancel,
  onHistory,
  onComments,
}: {
  b: MyBooking;
  tab: string;
  today: string;
  canEdit: boolean;
  selected: Set<string>;
  onToggle: (id: string) => void;
  onCancel: (id: string) => void;
  onHistory: (code: string) => void;
  onComments: (id: string, title: string) => void;
}) {
  const badge = TYPE_BADGE[b.type];
  const dur = slotDurationMin(b.date, b.startMin, b.endDate, b.endMin);
  const cancellable =
    (b.status === "CONFIRMED" || b.status === "PENDING_APPROVAL") && b.endDate >= today;
  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        {tab === "upcoming" && (
          <Checkbox
            checked={selected.has(b.id)}
            onCheckedChange={() => onToggle(b.id)}
            disabled={!cancellable}
            aria-label={`Select ${b.facility.name} booking`}
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{b.facility.building.name}</span>
            <span className="text-muted-foreground">/</span>
            <span className="font-medium">{b.facility.name}</span>
            <Badge variant="outline" className={badge.cls}>{badge.label}</Badge>
            {b.needAvSupport && (
              <Badge variant="outline" className="border-amber-400 bg-amber-100 text-amber-900 gap-1 text-[11px]">
                <Headphones className="h-3 w-3 text-amber-700" /> AV Support
              </Badge>
            )}
            {b.status === "PENDING_APPROVAL" && (
              <Badge variant="outline" className="border-amber-400 bg-amber-100 text-amber-900 gap-1 text-[11px]">
                <Clock className="h-3 w-3" /> Awaiting approval
              </Badge>
            )}
            {b.status === "REJECTED" && (
              <Badge variant="outline" className="border-red-300 bg-red-100 text-red-800 text-[11px]">
                Declined
              </Badge>
            )}
            {b.status === "CANCELLED" && <Badge variant="secondary">Cancelled</Badge>}
          </div>

          <div className="mt-1.5 flex items-center gap-1.5 text-sm font-medium">
            <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
            {fmtSlotRange(b.date, b.startMin, b.endDate, b.endMin)}
            <span className="text-xs text-muted-foreground">
              · {dur < 60 ? `${dur} min` : `${(dur / 60).toFixed(dur % 60 ? 1 : 0)} h`}
            </span>
          </div>

          {b.forUser && (
            <p className="mt-1 text-xs text-muted-foreground">
              Blocked for <strong>{b.forUser.name}</strong> (@{b.forUser.username})
            </p>
          )}
          {b.purpose && <p className="mt-1.5 text-sm">{b.purpose}</p>}

          {b.status === "PENDING_APPROVAL" && (
            <div className="mt-1.5 rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
              Waiting for the facility&apos;s approval person to confirm this slot. The slot is held for
              you meanwhile — you are emailed as soon as it is approved or declined.
            </div>
          )}
          {b.status === "REJECTED" && (
            <div className="mt-1.5 rounded-md bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
              Declined{b.decidedBy ? ` by ${b.decidedBy}` : ""}
              {b.decidedAt ? ` on ${fmtIstDateTime(b.decidedAt)}` : ""}
              {b.decisionNote ? ` — “${b.decisionNote}”` : ""} — the slot has been released.
            </div>
          )}
          {b.status === "CANCELLED" && (
            <div className="mt-1.5 rounded-md bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
              Cancelled{b.cancelledBy ? ` by ${b.cancelledBy.name} (@${b.cancelledBy.username})` : ""}
              {b.cancelledAt ? ` on ${fmtIstDateTime(b.cancelledAt)}` : ""}
              {b.cancelReason ? ` — “${b.cancelReason}”` : ""}
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-col items-end gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="rounded border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary hover:bg-muted"
              title="View this booking's history (created / edited / cancelled)"
              onClick={() => onHistory(b.code)}
            >
              ID {b.code}
            </button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              title="Booking history"
              onClick={() => onHistory(b.code)}
            >
              <History className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex gap-1.5">
            {b.pdf && (
              <Button variant="outline" size="icon" className="h-8 w-8" asChild title="Download attachment">
                <a href={apiPath(`/api/bookings/${b.id}/pdf`)} target="_blank" rel="noreferrer">
                  <FileText className="h-3.5 w-3.5" />
                </a>
              </Button>
            )}
            {b.decisionFileName && (
              <a
                href={apiPath(`/api/bookings/${b.id}/decision-file`)}
                className="inline-flex items-center gap-1 rounded border bg-muted/40 px-2 py-0.5 text-xs font-medium text-primary hover:bg-muted"
              >
                <Paperclip className="h-3 w-3" />
                {b.decisionFileName}
              </a>
            )}
            {(b.decidedAt || b.decisionFileName || (b.commentCount ?? 0) > 0) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1 px-2 text-xs"
                onClick={() => onComments(b.id, `${b.facility.name} (${b.code})`)}
              >
                <MessageSquare className="h-3 w-3" />
                Comments &amp; Files
                {(b.commentCount ?? 0) > 0 ? ` (${b.commentCount})` : ""}
              </Button>
            )}
            {cancellable && canEdit && !b.decidedAt && (
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                title="Edit on the booking calendar"
                asChild
              >
                <a href={apiPath(`/bookings/${b.facility.id}?edit=${b.id}`)}>
                  <Pencil className="h-3.5 w-3.5" />
                </a>
              </Button>
            )}
            {cancellable && (
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8 text-red-600 hover:text-red-700"
                title="Cancel booking"
                onClick={() => onCancel(b.id)}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
          <span className="text-[10px] text-muted-foreground">
            {fmtMin(b.startMin)}–{fmtMin(b.endMin)} IST
          </span>
        </div>
      </div>
    </Card>
  );
}

/* --------------------------- booking history dialog --------------------------- */

type HistoryEvent = {
  id: string;
  kind: "CREATED" | "EDITED" | "CANCELLED" | string;
  at: string;
  actorName: string | null;
  actorUsername: string | null;
  changes: { field: string; before: string; after: string }[] | null;
  reason: string | null;
};

export function BookingHistoryDialog({
  code,
  onClose,
}: {
  code: string | null;
  onClose: () => void;
}) {
  const [events, setEvents] = useState<HistoryEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!code) return;
    setEvents(null);
    setError(null);
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(apiPath(`/api/bookings/history?code=${encodeURIComponent(code)}`), {
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Could not load history");
        if (!cancelled) setEvents(data.events ?? []);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load history");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code]);

  const KIND_BADGE: Record<string, string> = {
    CREATED: "bg-green-100 text-green-800 border-green-300",
    EDITED: "bg-amber-100 text-amber-800 border-amber-300",
    CANCELLED: "bg-red-100 text-red-800 border-red-300",
    APPROVED: "bg-emerald-100 text-emerald-800 border-emerald-300",
    REJECTED: "bg-red-100 text-red-800 border-red-300",
  };

  return (
    <Dialog open={code !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>
            Booking history <span className="font-mono text-sm text-muted-foreground">{code}</span>
          </DialogTitle>
        </DialogHeader>
        {error && (
          <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        )}
        {!error && events === null && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading history…
          </p>
        )}
        {events !== null && (
          <div className="max-h-[55vh] overflow-auto">
            {events.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">
                No recorded history for this booking yet (bookings made before this feature have no trail).
              </p>
            ) : (
              <ol className="grid gap-2.5">
                {events.map((e) => (
                  <li key={e.id} className="rounded-md border p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className={KIND_BADGE[e.kind] ?? ""}>
                        {eventLabel(e.kind)}
                      </Badge>
                      <span className="text-xs text-muted-foreground">{fmtIstDateTime(e.at)}</span>
                      {e.actorName && (
                        <span className="text-xs text-muted-foreground">
                          by {e.actorName}{e.actorUsername ? ` (@${e.actorUsername})` : ""}
                        </span>
                      )}
                    </div>
                    {e.changes && e.changes.length > 0 && (
                      <div className="mt-2 grid gap-1">
                        {e.changes.map((c, i) => (
                          <div key={i} className="rounded bg-muted/50 px-2 py-1 text-xs">
                            <span className="font-semibold">{c.field}:</span>{" "}
                            <span className="text-muted-foreground line-through">{c.before || "(empty)"}</span>
                            {" → "}
                            <span>{c.after || "(empty)"}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {e.reason && (
                      <p className="mt-2 rounded bg-red-50 px-2 py-1 text-xs text-red-700">Reason: {e.reason}</p>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
