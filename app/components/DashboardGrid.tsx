"use client";
import { apiPath } from "sanapp-common-ui";
import { useMemo, useState } from "react";
import { Building2, CalendarClock, ChevronLeft, ChevronRight, Download, Filter, Headphones, RotateCcw, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DatePicker } from "./DatePicker";
import { MultiSearchableSelect } from "@/components/ui/multi-searchable-select";
import { addDays, fmtMin, mondayOf } from "@/lib/ist";
import { bookingStatusLabel } from "@/lib/labels";

export type DashSlot = {
  id: string;
  code: string;
  facilityId: string;
  status: string;
  type: string;
  date: string;
  endDate: string;
  startMin: number;
  endMin: number;
  purpose: string | null;
  needAvSupport: boolean;
  hasAvSupport: boolean;
  /** LAB facilities: the label, the supervisor and the department. */
  isLab: boolean;
  supervisor: string | null;
  department: string | null;
  /** SCHOLAR lab bookings: the scholar details taken from the registry. */
  rollNumber: string | null;
  natureOfAdmission: string | null;
  specialization: string | null;
  bookedByName: string;
  bookedForName: string | null;
  forUserScope?: string | null;
  bookedBy: string;
  decidedBy: string | null;
  decisionNote: string | null;
};

export type DashFacility = {
  id: string;
  name: string;
  buildingName: string;
  isLab: boolean;
  hasAvSupport: boolean;
  avSupportRequired: boolean;
  requiresApproval: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let t = start; t <= end; t += DAY_MS) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** Slots of one day in one column — includes multi-day slots that cover it. */
function daySlots(all: DashSlot[], day: string, facilityId: string): DashSlot[] {
  const dayIdx = Date.parse(`${day}T00:00:00Z`) / 60000;
  return all
    .filter(
      (s) =>
        s.facilityId === facilityId &&
        dayIdx >= Date.parse(`${s.date}T00:00:00Z`) / 60000 &&
        dayIdx <= Date.parse(`${s.endDate}T00:00:00Z`) / 60000
    )
    .sort((a, b) => (a.date === day ? (b.date === day ? a.startMin - b.startMin : -1) : 1));
}

function DayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return d.toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case "PENDING_APPROVAL":
      return "border-amber-400 bg-amber-100 text-amber-900";
    case "REJECTED":
      return "border-red-300 bg-red-100 text-red-800";
    case "CANCELLED":
      return "border-slate-300 bg-slate-100 text-slate-700";
    default:
      return "border-emerald-300 bg-emerald-100 text-emerald-900";
  }
}

export function DashboardGrid({
  today,
  from,
  to,
  facilities,
  slots,
}: {
  today: string;
  from: string;
  to: string;
  facilities: DashFacility[];
  slots: DashSlot[];
}) {
  const days = useMemo(() => daysBetween(from, to), [from, to]);

  const [selectedFacilities, setSelectedFacilities] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("CONFIRMED");
  const [facilityTypeFilter, setFacilityTypeFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [exportFrom, setExportFrom] = useState(from);
  const [exportTo, setExportTo] = useState(to);

  const visibleFacilities = useMemo(() => {
    return facilities.filter((f) => {
      if (selectedFacilities.length > 0 && !selectedFacilities.includes(f.id)) return false;
      if (facilityTypeFilter === "LAB" && !f.isLab) return false;
      if (facilityTypeFilter === "AV" && !f.hasAvSupport) return false;
      if (facilityTypeFilter === "STANDARD" && (f.isLab || f.hasAvSupport)) return false;
      return true;
    });
  }, [facilities, selectedFacilities, facilityTypeFilter]);

  const filteredSlots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return slots.filter((s) => {
      if (statusFilter !== "ALL" && s.status !== statusFilter) return false;
      if (q) {
        const hay = [
          s.code,
          s.bookedBy,
          s.bookedByName,
          s.bookedForName,
          s.supervisor,
          s.department,
          s.rollNumber,
          s.natureOfAdmission,
          s.specialization,
          s.purpose,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [slots, statusFilter, searchQuery]);

  const buildExportHref = (opts: { all?: boolean; ids?: string[] }) => {
    const params = new URLSearchParams();
    if (opts.all) {
      params.set("all", "1");
      return apiPath(`/api/dashboard/export?${params.toString()}`);
    }
    const targetIds = opts.ids ?? (selectedFacilities.length > 0 ? selectedFacilities : visibleFacilities.map((f) => f.id));
    if (targetIds.length > 0) params.set("facilityId", targetIds.join(","));
    if (/^\d{4}-\d{2}-\d{2}$/.test(exportFrom)) params.set("from", exportFrom);
    if (/^\d{4}-\d{2}-\d{2}$/.test(exportTo)) params.set("to", exportTo);
    if (statusFilter && statusFilter !== "ALL") params.set("status", statusFilter);
    if (facilityTypeFilter && facilityTypeFilter !== "ALL") params.set("facilityType", facilityTypeFilter);
    if (searchQuery.trim()) params.set("q", searchQuery.trim());
    return apiPath(`/api/dashboard/export?${params.toString()}`);
  };

  function resetFilters() {
    setSelectedFacilities([]);
    setStatusFilter("CONFIRMED");
    setFacilityTypeFilter("ALL");
    setSearchQuery("");
    setExportFrom(from);
    setExportTo(to);
  }

  // Weeks always run Monday → Sunday; `from` is already that Monday.
  const prevWeek = addDays(from, -7);
  const nextWeek = addDays(from, 7);
  const thisWeek = mondayOf(today);
  const isCurrentWeek = from === thisWeek;

  return (
    <div className="grid gap-4 mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" asChild>
          <a href={apiPath(`/admin/dashboard?week=${prevWeek}`)}>
            <ChevronLeft className="h-4 w-4" /> Previous week
          </a>
        </Button>
        <Button variant={isCurrentWeek ? "secondary" : "outline"} size="sm" asChild>
          <a href={apiPath("/admin/dashboard")}>This week</a>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <a href={apiPath(`/admin/dashboard?week=${nextWeek}`)}>
            Next week <ChevronRight className="h-4 w-4" />
          </a>
        </Button>
        <span className="text-sm text-muted-foreground">
          {isCurrentWeek ? "Showing this week" : "Showing week"} · Mon {from} → Sun {to}
        </span>
      </div>

      {facilities.length > 0 && (
        <Card className="border bg-muted/20">
          <CardContent className="p-4 grid gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Filter className="h-4 w-4 text-primary" />
                <span>Filter &amp; Export Bookings (Excel / CSV)</span>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={resetFilters} className="h-8 text-xs">
                <RotateCcw className="h-3.5 w-3.5 mr-1" /> Reset filters
              </Button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="grid gap-1.5 sm:col-span-2">
                <Label className="text-xs font-medium">Facilities (optional — blank = all accessible)</Label>
                <MultiSearchableSelect
                  aria-label="Filter facilities"
                  value={selectedFacilities}
                  onValueChange={setSelectedFacilities}
                  options={facilities.map((f) => ({
                    value: f.id,
                    label: f.name,
                    hint: [f.buildingName, f.isLab ? "LAB" : null, f.hasAvSupport ? "AV" : null].filter(Boolean).join(" · "),
                    keywords: `${f.buildingName} ${f.isLab ? "lab" : ""} ${f.hasAvSupport ? "av" : ""}`,
                  }))}
                  placeholder="All accessible facilities…"
                  searchPlaceholder="Search facility or building…"
                  emptyText="No facilities match"
                />
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="dash-status-filter" className="text-xs font-medium">Booking status</Label>
                <select
                  id="dash-status-filter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="CONFIRMED">Confirmed / Approved only</option>
                  <option value="PENDING_APPROVAL">Awaiting approval</option>
                  <option value="REJECTED">Declined</option>
                  <option value="CANCELLED">Cancelled</option>
                  <option value="ALL">All statuses</option>
                </select>
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="dash-type-filter" className="text-xs font-medium">Facility type</Label>
                <select
                  id="dash-type-filter"
                  value={facilityTypeFilter}
                  onChange={(e) => setFacilityTypeFilter(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="ALL">All facility types</option>
                  <option value="LAB">LAB facilities only</option>
                  <option value="AV">AV facilities only</option>
                  <option value="STANDARD">Standard facilities only</option>
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
              <div className="grid gap-1.5">
                <Label htmlFor="export-from" className="text-xs font-medium">Export from date</Label>
                <DatePicker
                  id="export-from"
                  className="h-9 w-full"
                  value={exportFrom}
                  onChange={setExportFrom}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="export-to" className="text-xs font-medium">Export to date</Label>
                <DatePicker
                  id="export-to"
                  className="h-9 w-full"
                  value={exportTo}
                  onChange={setExportTo}
                />
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <Label htmlFor="dash-search" className="text-xs font-medium">
                  Search (code, scholar/booker, supervisor, department, roll no., purpose)
                </Label>
                <div className="relative">
                  <Search className="h-4 w-4 text-muted-foreground absolute left-2.5 top-2.5" />
                  <Input
                    id="dash-search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Type to filter dashboard and export…"
                    className="pl-8 h-9 bg-background"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>
                  Showing <strong>{visibleFacilities.length}</strong> of {facilities.length} accessible facilit{facilities.length === 1 ? "y" : "ies"}
                </span>
                {(exportFrom || exportTo) && (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs"
                    onClick={() => {
                      setExportFrom("");
                      setExportTo("");
                    }}
                  >
                    Clear export dates (all time)
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="default" size="sm" asChild>
                  <a
                    href={buildExportHref({ all: false })}
                    title="Download all matching bookings with full details (department, scholar, supervisor, lab/AV flags, dates, times, approval/cancellation details) as Excel-ready CSV"
                  >
                    <Download className="h-4 w-4" />
                    Export Filtered ({visibleFacilities.length} facilit{visibleFacilities.length === 1 ? "y" : "ies"})
                  </a>
                </Button>
                <Button variant="outline" size="sm" asChild>
                  <a
                    href={buildExportHref({ all: true })}
                    title="Download every booking across all accessible facilities, all dates and all statuses"
                  >
                    <Download className="h-4 w-4" />
                    Export All ({facilities.length} facilities)
                  </a>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {visibleFacilities.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-sm text-muted-foreground">
            {facilities.length === 0
              ? "No facilities have been assigned to your dashboard yet."
              : "No facilities match the active filters."}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6">
          {visibleFacilities.map((f) => {
            const facilitySlots = filteredSlots.filter((s) => s.facilityId === f.id);
            return (
              <Card key={f.id} className="overflow-hidden">
                <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-4 py-3">
                  <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">{f.buildingName}</span>
                  <span className="text-muted-foreground">/</span>
                  <span className="font-semibold">{f.name}</span>
                  {f.isLab && (
                    <Badge variant="outline" className="border-sky-400 bg-sky-50 text-sky-900 text-[11px]">
                      LAB
                    </Badge>
                  )}
                  {f.hasAvSupport && (
                    <Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-900 text-[11px]">
                      AV{f.avSupportRequired ? " (Required)" : ""}
                    </Badge>
                  )}
                  {f.requiresApproval && (
                    <Badge variant="outline" className="text-[11px]">
                      Approval
                    </Badge>
                  )}
                  <Badge variant="secondary" className="ml-auto">
                    {facilitySlots.length} slot{facilitySlots.length === 1 ? "" : "s"} this week
                  </Badge>
                  <Button variant="outline" size="sm" asChild>
                    <a
                      href={buildExportHref({ ids: [f.id] })}
                      title="Download this facility's matching booking history with full details for Excel"
                    >
                      <Download className="h-3.5 w-3.5" /> Export CSV
                    </a>
                  </Button>
                </div>
                <CardContent className="min-w-0 p-3">
                  <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
                    {days.map((day) => {
                      const list = daySlots(facilitySlots, day, f.id);
                      const isToday = day === today;
                      return (
                        <div
                          key={day}
                          className={`min-w-0 rounded-lg border p-2 ${isToday ? "border-primary/40 bg-primary/5 shadow-sm" : "bg-card"}`}
                        >
                          <div className="mb-2 flex items-baseline justify-between">
                            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                              {DayLabel(day)}
                            </span>
                            <span className={`text-xs font-medium ${isToday ? "text-primary" : "text-muted-foreground"}`}>
                              {day.slice(5)}
                            </span>
                          </div>
                          {list.length === 0 ? (
                            <p className="py-3 text-center text-xs text-muted-foreground/50">—</p>
                          ) : (
                            <div className="grid gap-1.5">
                              {list.map((s) => (
                                <div
                                  key={s.id + day}
                                  className="min-w-0 overflow-hidden rounded-md border-l-2 border-l-primary/60 bg-muted/60 px-2 py-1.5 text-xs"
                                  title={s.purpose ?? undefined}
                                >
                                  <div className="flex items-center gap-1 font-medium">
                                    <CalendarClock className="h-3 w-3 shrink-0 text-primary" />
                                    <span className="truncate">
                                      {day === s.date && s.endDate === day
                                        ? `${fmtMin(s.startMin)}–${fmtMin(s.endMin)}`
                                        : day === s.date
                                          ? `from ${fmtMin(s.startMin)}`
                                          : day === s.endDate
                                            ? `until ${fmtMin(s.endMin)}`
                                            : "all day"}
                                    </span>
                                  </div>
                                  <div className="mt-1 flex flex-wrap gap-1">
                                    {s.status !== "CONFIRMED" && (
                                      <Badge variant="outline" className={`px-1 py-0 text-[10px] ${statusBadgeClass(s.status)}`}>
                                        {bookingStatusLabel(s.status)}
                                      </Badge>
                                    )}
                                    {s.needAvSupport && (
                                      <Badge variant="outline" className="gap-0.5 border-amber-400 bg-amber-100 text-amber-900 px-1 py-0 text-[10px]">
                                        <Headphones className="h-2.5 w-2.5" /> AV
                                      </Badge>
                                    )}
                                    {s.isLab && (
                                      <Badge variant="outline" className="gap-0.5 border-sky-400 bg-sky-100 text-sky-900 px-1 py-0 text-[10px]">
                                        LAB
                                      </Badge>
                                    )}
                                  </div>
                                  <div className="mt-1 truncate text-muted-foreground" title={s.bookedBy}>
                                    {s.bookedBy}
                                  </div>
                                  {(s.supervisor || s.department) && (
                                    <div
                                      className="mt-0.5 line-clamp-2 break-words text-[11px] text-muted-foreground"
                                      title={`${s.supervisor ?? ""}${
                                        s.supervisor && s.department ? " · " : ""
                                      }${s.department ?? ""}`}
                                    >
                                      {s.supervisor ? `Supervisor: ${s.supervisor}` : null}
                                      {s.supervisor && s.department ? " · " : null}
                                      {s.department ? `Dept: ${s.department}` : null}
                                    </div>
                                  )}
                                  {(s.rollNumber || s.natureOfAdmission || s.specialization) && (
                                    <div
                                      className="mt-0.5 line-clamp-2 break-words text-[11px] text-muted-foreground"
                                      title={[
                                        s.rollNumber ? `Roll: ${s.rollNumber}` : null,
                                        s.natureOfAdmission
                                          ? `Nature of admission: ${s.natureOfAdmission}`
                                          : null,
                                        s.specialization ? `Specialization: ${s.specialization}` : null,
                                      ]
                                        .filter(Boolean)
                                        .join(" · ")}
                                    >
                                      {s.rollNumber ? `Roll: ${s.rollNumber}` : null}
                                      {s.rollNumber && (s.natureOfAdmission || s.specialization)
                                        ? " · "
                                        : null}
                                      {s.natureOfAdmission ? `Nature: ${s.natureOfAdmission}` : null}
                                      {s.natureOfAdmission && s.specialization ? " · " : null}
                                      {s.specialization ? `Specialization: ${s.specialization}` : null}
                                    </div>
                                  )}
                                  {s.purpose && (
                                    <div className="mt-0.5 line-clamp-2 break-words text-[11px]">
                                      {s.purpose}
                                    </div>
                                  )}
                                  <div
                                    className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground/70"
                                    title={s.code}
                                  >
                                    {s.code}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
