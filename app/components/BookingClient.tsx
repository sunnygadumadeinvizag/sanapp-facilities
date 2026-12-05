"use client";
import { apiPath } from "sanapp-common-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Check,
  CheckCircle2,
  Clock,
  Crosshair,
  Headphones,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TimeGrid, type BookingBlock, type FocusRequest, type RangeSelection } from "./TimeGrid";
import {
  FULL_DAY,
  availabilityError,
  availabilityLines,
  isFullDay,
  weekdayOf,
  type Availability,
} from "@/lib/availability";
import { DatePicker } from "./DatePicker";
import { effectiveMaxMinutes, capLabel } from "@/lib/limits";
import { primaryRoleLabel } from "@/lib/labels";
import {
  PDF_MAX_BYTES,
  SLOT_MAX_MINUTES,
  addDays,
  fmtDuration,
  fmtMin,
  fmtSlotRange,
  istDateKey,
  istMinute,
  istNow,
  mondayOf,
  slotDurationMin,
  slotIndex,
} from "@/lib/ist";
import { labDetailsError, scholarLabDetailsError } from "@/lib/lab";

export type SlotItem = {
  id: string;
  startDate: string;
  endDate: string;
  startMin: number;
  endMin: number;
  bookerName: string;
  bookerUsername?: string;
  bookerPrimaryRole?: string | null;
  forName: string | null;
  forUsername?: string | null;
  forPrimaryRole?: string | null;
  needAvSupport?: boolean;
  /** CONFIRMED / PENDING_APPROVAL — a held request is shown as such. */
  status?: string;
};

/** A scholar's registry details, filled in automatically on a LAB booking. */
export type ScholarProfile = {
  rollNumber: string | null;
  department: string | null;
  natureOfAdmission: string | null;
  specialization: string | null;
};

export type BookingMe = {
  name: string;
  primaryRole: string;
  role: string;
  /** Present for a SCHOLAR: roll number, department and admission details. */
  scholarProfile?: ScholarProfile | null;
  /** POC of this facility or its building (or an app ADMIN). */
  isPocHere: boolean;
  /**
   * Books directly, with no approval request — an app admin or one of this
   * facility's approval people. Everybody else submits a request that waits.
   */
  booksDirectly: boolean;
  /**
   * May block a slot for another user: a POC of the facility / its building, an
   * app admin, or one of the facility's approval people.
   */
  mayBlockForOthers: boolean;
};

const WEEK_DAYS = 7;

/** A pending selection with a stable id (survives merges/edits without key churn). */
type PendingRange = { id: number; range: RangeSelection };

/** Absolute minute index of a wall-clock point (same math as slotIndex). */
function absMin(r: { startDate: string; startMin: number; endDate: string; endMin: number }): [number, number] {
  return [
    slotIndex(r.startDate, r.startMin),
    slotIndex(r.endDate, r.endMin),
  ];
}

/** Union of two ranges (min start, max end) — used when a drag/edit touches another range. */
function unionRange(a: RangeSelection, b: RangeSelection): RangeSelection {
  const [aS, aE] = absMin(a);
  const [bS, bE] = absMin(b);
  const s = new Date(Math.min(aS, bS) * 60000);
  const e = new Date(Math.max(aE, bE) * 60000);
  return {
    startDate: s.toISOString().slice(0, 10),
    startMin: s.getUTCHours() * 60 + s.getUTCMinutes(),
    endDate: e.toISOString().slice(0, 10),
    endMin: e.getUTCHours() * 60 + e.getUTCMinutes(),
  };
}

/** True when two ranges overlap or are exactly adjacent (share a boundary). */
function rangesTouch(a: RangeSelection, b: RangeSelection): boolean {
  const [aS, aE] = absMin(a);
  const [bS, bE] = absMin(b);
  return aS <= bE && aE >= bS;
}

/** Strict overlap — sharing a boundary (adjacent slots) is allowed. */
function rangesOverlapStrict(a: RangeSelection, b: RangeSelection): boolean {
  const [aS, aE] = absMin(a);
  const [bS, bE] = absMin(b);
  return aS < bE && aE > bS;
}

function parseTime(v: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h < 0 || h > 23 || mm < 0 || mm > 59) return null;
  return h * 60 + mm;
}


function fmtDateHeading(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

/** Details of a slot the server says was booked while the user was filling the form. */
export type ConflictInfo = {
  /** The range this user tried to book. */
  range: RangeSelection;
  /** Who holds the conflicting booking (booker or the user it is blocked for). */
  booker: string | null;
  /** The already-booked slot that collided. */
  date: string;
  endDate: string;
  startMin: number;
  endMin: number;
};

export type EditBookingInfo = {
  id: string;
  date: string;
  endDate: string;
  startMin: number;
  endMin: number;
  purpose: string | null;
  isPublicPurpose?: boolean;
  type: "SELF" | "ON_BEHALF" | "LONG";
  forUserId?: string | null;
  /** Name of the PDF currently attached to this booking (if any). */
  pdfName?: string | null;
  isPublicAttachment?: boolean;
  needAvSupport?: boolean;
  /** LAB facilities: the supervisor and department stored on the booking. */
  supervisorUsername?: string | null;
  supervisorName?: string | null;
  department?: string | null;
  /** SCHOLAR lab bookings: the registry details stored on the booking. */
  rollNumber?: string | null;
  natureOfAdmission?: string | null;
  specialization?: string | null;
  /** Primary role of the person an ON_BEHALF booking was made for. */
  forPrimaryRole?: string | null;
  version?: number;
};

export function BookingClient({
  facility,
  buildingName,
  today,
  todaySlots,
  me,
  availability = FULL_DAY,
  avSupportRequired = false,
  canManage = false,
  eligible,
  deniedByOverride = false,
  nowMin = 0,
  maxMinutes = null,
  buildingMaxMinutes = null,
  roleLimits = [],
  editBooking = null,
  onEdited,
  approverNames = [],
}: {
  facility: {
    id: string;
    name: string;
    hasAvSupport?: boolean;
    requiresApproval?: boolean;
    /** A LAB facility: supervisor and department are mandatory on a booking. */
    isLab?: boolean;
  };
  buildingName: string;
  today: string;
  todaySlots: SlotItem[];
  me: BookingMe;
  eligible: boolean;
  deniedByOverride?: boolean;
  nowMin?: number;
  maxMinutes?: number | null;
  buildingMaxMinutes?: number | null;
  roleLimits?: { role: string; maxMinutes: number }[];
  /** The facility's bookable hours and closed days. */
  availability?: Availability;
  /** An AV facility whose bookings always need an AV technician. */
  avSupportRequired?: boolean;
  /** Names shown in the "approval required" notes (empty = unnamed POC/admin). */
  approverNames?: string[];
  /** May change the facility's availability (admin / approval person / POC). */
  canManage?: boolean;
  editBooking?: EditBookingInfo | null;
  onEdited?: () => void;
}) {
  const router = useRouter();
  const canPoc = me.isPocHere || me.role === "ADMIN";
  // Blocking a slot for somebody else: controlled by facility overrides + POC/approver/admin status.
  const canBlockFor = me.mayBlockForOthers;
  const isAdmin = me.role === "ADMIN";
  // A LAB facility may not be booked without naming the supervisor (a faculty
  // member) and the department the session belongs to.
  const isLabFacility = Boolean(facility.isLab);
  // Every booking on an AV-required facility needs the AV technician.
  const avRequired = Boolean(avSupportRequired) && Boolean(facility.hasAvSupport);

  // Live IST clock: keeps the past-time shading and the conflict checks fresh
  // while the page stays open (server-provided today/nowMin go stale).
  const [clock, setClock] = useState<{ today: string; nowMin: number }>({ today, nowMin });
  useEffect(() => {
    const tick = () => {
      const n = istNow();
      setClock({ today: istDateKey(n), nowMin: istMinute(n) });
    };
    tick();
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, []);

  const effMax = useMemo(
    () => effectiveMaxMinutes({ maxMinutes }, roleLimits, me.primaryRole, buildingMaxMinutes),
    [maxMinutes, buildingMaxMinutes, roleLimits, me.primaryRole]
  );
  const effMaxLabel = capLabel(effMax);

  // Active day and view mode (Day / 3-Day / Week) for easy mobile navigation
  const [activeDay, setActiveDay] = useState(() => editBooking?.date ?? today);
  const [weekStart, setWeekStart] = useState(() => mondayOf(activeDay));
  const [viewMode, setViewMode] = useState<"day" | "3day" | "week">("week");
  const [showQuickAdd, setShowQuickAdd] = useState(false);

  // Auto-switch to Day view on mobile screens on initial load
  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setViewMode("day");
    }
  }, []);

  const [bookings, setBookings] = useState<BookingBlock[]>([]);
  const [loading, setLoading] = useState(false);
  const [ranges, setRanges] = useState<PendingRange[]>(() =>
    editBooking
      ? [
          {
            id: 0,
            range: {
              startDate: editBooking.date,
              startMin: editBooking.startMin,
              endDate: editBooking.endDate || editBooking.date,
              endMin: editBooking.endMin,
            },
          },
        ]
      : []
  );
  const idRef = useRef(editBooking ? 1 : 0);
  // Mirror of `ranges` so event handlers can validate against the current
  // selection synchronously (state updates are async).
  const rangesRef = useRef<PendingRange[]>(ranges);
  function applyRanges(next: PendingRange[]) {
    rangesRef.current = next;
    setRanges(next);
  }
  const [focusReq, setFocusReq] = useState<FocusRequest | null>(null);
  const focusNonce = useRef(0);
  const [rejectMsg, setRejectMsg] = useState<string | null>(null);
  const [forOther, setForOther] = useState(editBooking ? editBooking.type === "ON_BEHALF" : false);
  const [forUserScope, setForUserScope] = useState<"INSTITUTE" | "EXTERNAL">("INSTITUTE");
  const [forExternalName, setForExternalName] = useState("");
  const [manualRollNumber, setManualRollNumber] = useState("");
  const [manualNatureOfAdmission, setManualNatureOfAdmission] = useState("");
  const [manualSpecialization, setManualSpecialization] = useState("");
  const [forQuery, setForQuery] = useState("");
  const [forResults, setForResults] = useState<
    {
      id: string;
      username: string;
      name: string;
      primaryRole?: string | null;
      departmentName?: string | null;
      rollNo?: string | null;
      natureOfAdmission?: string | null;
      discipline?: string | null;
    }[]
  >([]);
  const [forUserId, setForUserId] = useState(editBooking?.forUserId ?? "");
  // Role and registry details of the person a block is for — a SCHOLAR's lab
  // booking carries the same details whether booked for themselves or by a POC.
  const [forPrimaryRole, setForPrimaryRole] = useState<string | null>(
    editBooking?.forPrimaryRole ?? null
  );
  const [forProfile, setForProfile] = useState<ScholarProfile | null>(null);

  // On a facility that requires an approval, only an app admin or one of its
  // approval people books a slot directly — their own slot, and the slot they
  // block for somebody else, is confirmed the moment they submit it, because
  // they are the ones who decide. Everyone else — POCs included — SUBMITS A
  // REQUEST that waits, and the panel under the button says which of the two
  // applies, so the amber note never contradicts the button.
  const directBooker = Boolean(facility.requiresApproval) && me.booksDirectly;
  const needsApproval = Boolean(facility.requiresApproval) && !me.booksDirectly;

  // ---- LAB facilities: the supervisor and the department -----------------
  // The supervisor is a faculty member (the SSO registry's teaching staff) and
  // the department comes from the same registry, so both stay in step with the
  // institute directory.
  const [supervisor, setSupervisor] = useState<{ username: string; name: string } | null>(
    editBooking?.supervisorUsername
      ? {
          username: editBooking.supervisorUsername,
          name: editBooking.supervisorName ?? editBooking.supervisorUsername,
        }
      : null
  );
  const [supervisorQuery, setSupervisorQuery] = useState(
    editBooking?.supervisorName
      ? `${editBooking.supervisorName} (@${editBooking.supervisorUsername ?? ""})`
      : ""
  );
  const [supervisorResults, setSupervisorResults] = useState<
    { id: string; username: string; name: string; departmentName?: string | null }[]
  >([]);
  const [isOtherFaculty, setIsOtherFaculty] = useState(
    Boolean(editBooking?.supervisorName && !editBooking?.supervisorUsername)
  );
  const [otherFacultyName, setOtherFacultyName] = useState(
    editBooking?.supervisorName && !editBooking?.supervisorUsername ? editBooking.supervisorName : ""
  );
  const effectiveSupervisorUsername = isOtherFaculty ? "" : (supervisor?.username ?? "");
  const effectiveSupervisorName = isOtherFaculty ? otherFacultyName.trim() : (supervisor?.name ?? "");
  const [department, setDepartment] = useState(editBooking?.department ?? "");
  const [departments, setDepartments] = useState<string[]>([]);
  const [purpose, setPurpose] = useState(editBooking?.purpose ?? "");
  // Description and attachment are visible to everyone by default; the
  // "Hide" checkboxes flip the flag off for this booking.
  const [isPublicPurpose, setIsPublicPurpose] = useState(editBooking?.isPublicPurpose ?? true);
  // On an AV-required facility the AV technician is always requested, and the
  // booker cannot turn it off.
  const [needAvSupport, setNeedAvSupport] = useState(
    avSupportRequired ? true : (editBooking?.needAvSupport ?? false)
  );
  const [pdfName, setPdfName] = useState("");
  const [pdf, setPdf] = useState<File | null>(null);
  const [pdfClear, setPdfClear] = useState(false);
  const [isPublicAttachment, setIsPublicAttachment] = useState(editBooking?.isPublicAttachment ?? true);
  const existingPdfName = editBooking?.pdfName ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // The readable booking reference (FACLTY-BKG-R…) handed back by the API,
  // shown beside the success message so it can be quoted later.
  const [successCode, setSuccessCode] = useState<string | null>(null);
  const rejectTimer = useRef<number | null>(null);
  // Set when the server rejects a slot because someone else booked it while
  // this user was completing the form (the classic two-user race).
  const [conflictModal, setConflictModal] = useState<ConflictInfo | null>(null);
  const [isAddingSlot, setIsAddingSlot] = useState(false);

  // Week days for the current weekStart
  const weekDays = useMemo(
    () => Array.from({ length: WEEK_DAYS }, (_, i) => addDays(weekStart, i)),
    [weekStart]
  );

  // Days currently visible on the TimeGrid based on viewMode
  const displayedDays = useMemo(() => {
    if (viewMode === "day") {
      return [activeDay];
    }
    if (viewMode === "3day") {
      return [activeDay, addDays(activeDay, 1), addDays(activeDay, 2)];
    }
    return weekDays;
  }, [viewMode, activeDay, weekDays]);

  const loadBookings = useCallback(
    async (start: string) => {
      const end = addDays(start, WEEK_DAYS - 1);
      try {
        setLoading(true);
        const res = await fetch(apiPath(`/api/bookings?facilityId=${facility.id}&from=${start}&to=${end}`), {
          cache: "no-store",
        });
        if (res.ok) {
          const data = await res.json();
          setBookings(
            (data.bookings ?? []).map((b: any) => ({
              id: b.id,
              startDate: b.date,
              endDate: b.endDate || b.date,
              startMin: b.startMin,
              endMin: b.endMin,
              label: b.forUser
                ? `${b.forUser.name} (@${b.forUser.username})`
                : `${b.user?.name} (@${b.user?.username})`,
              bookerName: b.user?.name ?? "Unknown",
              bookerUsername: b.user?.username ?? "",
              bookerPrimaryRole: b.user?.primaryRole ?? null,
              forName: b.forUser?.name ?? null,
              forUsername: b.forUser?.username ?? null,
              forPrimaryRole: b.forUser?.primaryRole ?? null,
              // True when the server redacted this slot for this viewer: only
              // the time, who booked it and its state are on screen.
              redacted: Boolean(b.redacted),
              purpose: b.purpose ?? null,
              isPublicPurpose: Boolean(b.isPublicPurpose),
              pdf: Boolean(b.pdf),
              pdfName: b.pdfName ?? null,
              isPublicAttachment: Boolean(b.isPublicAttachment),
              needAvSupport: Boolean(b.needAvSupport),
              status: b.status,
            }))
          );
        }
      } catch {
        /* keep current */
      } finally {
        setLoading(false);
      }
    },
    [facility.id]
  );

  useEffect(() => {
    void loadBookings(weekStart);
  }, [weekStart, loadBookings]);

  // The department list is loaded once, and only for a lab facility.
  useEffect(() => {
    if (!isLabFacility) return;
    let live = true;
    void (async () => {
      try {
        const res = await fetch(apiPath("/api/departments"));
        if (!res.ok) return;
        const data = await res.json();
        if (live) {
          setDepartments(
            (data.departments ?? [])
              .map((d: { name?: string }) => String(d?.name ?? "").trim())
              .filter(Boolean)
          );
        }
      } catch {
        /* the picker falls back to a typed department */
      }
    })();
    return () => {
      live = false;
    };
  }, [isLabFacility]);

  async function searchSupervisors(q: string) {
    if (!q.trim()) {
      setSupervisorResults([]);
      return;
    }
    try {
      const res = await fetch(apiPath(`/api/users?kind=faculty&q=${encodeURIComponent(q)}`));
      if (res.ok) {
        const data = await res.json();
        setSupervisorResults(data.users ?? []);
      }
    } catch {
      setSupervisorResults([]);
    }
  }

  async function searchUsers(q: string) {
    if (!q.trim()) {
      setForResults([]);
      return;
    }
    try {
      const res = await fetch(apiPath(`/api/users?kind=sso&q=${encodeURIComponent(q)}`));
      if (res.ok) {
        const data = await res.json();
        setForResults(data.users ?? []);
      }
    } catch {
      setForResults([]);
    }
  }

  function pickFile(f: File | null) {
    if (!f) {
      setPdf(null);
      setPdfName("");
      setPdfClear(false);
      return;
    }
    if (!f.name.toLowerCase().endsWith(".pdf")) {
      setError("Attachment must be a PDF file");
      return;
    }
    if (f.size > PDF_MAX_BYTES) {
      setError("PDF attachment must be 1 MB or smaller");
      return;
    }
    setError(null);
    setPdf(f);
    setPdfName(f.name);
    setPdfClear(false);
  }

  // The booking being edited must never conflict with itself, otherwise the
  // same slot shows up as "already booked" and blocks moving/resizing it — and
  // the "add slot" widgets below would refuse to replace its own range.
  const otherBookings = useMemo(
    () => (editBooking ? bookings.filter((b) => b.id !== editBooking.id) : bookings),
    [bookings, editBooking]
  );

  /**
   * Auto-commit a selected/dragged range (called by TimeGrid on pointer release
   * or tap, and by the "Add New Slot" / "Save Slot" widgets).
   *
   * Returns false when the range was rejected, so the caller can keep the times
   * the user typed on screen instead of quietly dropping them.
   */
  function commitRange(range: RangeSelection, mergeIndices?: number[]): boolean {
    // The facility's own hours and closed days come first: a slot outside them
    // is rejected whether it was dragged, tapped or typed. The slot a booking
    // already holds is exempt - it was valid when it was made, and an edit must
    // stay possible after the hours were narrowed.
    const outside = isOriginalRange(range)
      ? null
      : availabilityError(
          availability,
          range.startDate,
          range.startMin,
          range.endDate,
          range.endMin
        );
    if (outside) {
      rejectRange(outside);
      return false;
    }
    const prev = rangesRef.current;
    // In edit mode there is exactly one range — a new selection replaces it.
    if (editBooking) {
      applyRanges([{ id: prev[0]?.id ?? ++idRef.current, range }]);
      return true;
    }
    if (mergeIndices && mergeIndices.length > 0) {
      const keep = prev.filter((_, i) => !mergeIndices.includes(i));
      const id = prev[mergeIndices[0]]?.id ?? ++idRef.current;
      applyRanges([{ id, range }, ...keep]);
      return true;
    }
    // A new slot may not overlap a slot already picked for this booking —
    // otherwise one booking would claim the same time twice.
    if (prev.some((p) => rangesOverlapStrict(p.range, range))) {
      rejectRange("That time is already part of this booking — remove or edit the selected slot first.");
      return false;
    }
    applyRanges([...prev, { id: ++idRef.current, range }]);
    return true;
  }

  function rejectRange(msg?: string) {
    setRejectMsg(
      msg ??
        "That range overlaps an already-booked slot or the past — nothing was added."
    );
    if (rejectTimer.current) window.clearTimeout(rejectTimer.current);
    rejectTimer.current = window.setTimeout(() => setRejectMsg(null), 4000);
  }

  function removeRange(id: number) {
    applyRanges(rangesRef.current.filter((p) => p.id !== id));
  }

  /** Validate and apply a From/To edit; merges any other selection it now touches. */
  function updateRange(id: number, next: RangeSelection): string | null {
    const dur = slotDurationMin(next.startDate, next.startMin, next.endDate, next.endMin);
    if (dur < 15) return "End must be at least 15 minutes after start.";
    if (!isOriginalRange(next)) {
      const outside = availabilityError(
        availability,
        next.startDate,
        next.startMin,
        next.endDate,
        next.endMin
      );
      if (outside) return outside;
    }
    if (slotIndex(next.startDate, next.startMin) <= slotIndex(clock.today, clock.nowMin)) {
      return "Start must be in the future.";
    }
    const overlapsBooking = otherBookings.some((b) => {
      const [s, e] = absMin(next);
      return s < slotIndex(b.endDate, b.endMin) && e > slotIndex(b.startDate, b.startMin);
    });
    if (overlapsBooking) return "That range overlaps an already-booked slot.";
    // May not overlap another slot picked for this same booking.
    if (rangesRef.current.some((p) => p.id !== id && rangesOverlapStrict(p.range, next))) {
      return "That range overlaps another slot selected in this booking.";
    }
    let merged = next;
    const absorbed = new Set<number>();
    for (const p of rangesRef.current) {
      if (p.id === id) continue;
      if (rangesTouch(merged, p.range)) {
        merged = unionRange(merged, p.range);
        absorbed.add(p.id);
      }
    }
    applyRanges([{ id, range: merged }, ...rangesRef.current.filter((p) => p.id !== id && !absorbed.has(p.id))]);
    return null;
  }

  // The slot the booking already has. In edit mode that slot keeps the hours /
  // caps it was booked under: narrowing availability later must not stop the
  // booker from editing its description or AV choice. Only a NEW range is held
  // to today's rules (the server enforces the same rule).
  const originalRange: RangeSelection | null = editBooking
    ? {
        startDate: editBooking.date,
        startMin: editBooking.startMin,
        endDate: editBooking.endDate || editBooking.date,
        endMin: editBooking.endMin,
      }
    : null;
  const isOriginalRange = (r: RangeSelection) =>
    Boolean(
      originalRange &&
        r.startDate === originalRange.startDate &&
        r.endDate === originalRange.endDate &&
        r.startMin === originalRange.startMin &&
        r.endMin === originalRange.endMin
    );

  const anyLong = ranges.some((p) => {
    if (isOriginalRange(p.range)) return false;
    const dur = slotDurationMin(p.range.startDate, p.range.startMin, p.range.endDate, p.range.endMin);
    return effMax !== null ? dur > effMax : false;
  });
  const isOnBehalf = forOther;
  // A LAB booking always needs a description and a PDF attachment, on top of
  // the long/on-behalf rule that already forces a description.
  const needPurpose = anyLong || isOnBehalf || isLabFacility;
  // A lab booking for a scholar — the booker themselves, or the person a block
  // is for — carries the scholar's registry details automatically. Only the
  // supervisor is chosen on the form.
  const scholarBooker =
    isLabFacility && (me.primaryRole === "SCHOLAR" || (isOnBehalf && forPrimaryRole === "SCHOLAR"));

  // Details stored on the booking being edited win over the registry, so an
  // old record stays exactly as it was recorded.
  const storedScholarProfile: ScholarProfile | null =
    editBooking &&
    (editBooking.rollNumber ||
      editBooking.department ||
      editBooking.natureOfAdmission ||
      editBooking.specialization)
      ? {
          rollNumber: editBooking.rollNumber ?? null,
          department: editBooking.department ?? null,
          natureOfAdmission: editBooking.natureOfAdmission ?? null,
          specialization: editBooking.specialization ?? null,
        }
      : null;
  const scholarProfile: ScholarProfile | null = scholarBooker
    ? isOnBehalf
      ? (forProfile ?? storedScholarProfile)
      : (storedScholarProfile ?? me.scholarProfile ?? null)
    : null;
  const scholarRollNumber = scholarProfile?.rollNumber ?? "";
  const scholarDepartment = scholarProfile?.department ?? "";
  // A scholar's department comes from the registry and is not editable; every
  // other lab booker still chooses the department the work belongs to.
  const bookingDepartment = scholarBooker ? scholarDepartment || department : department;

  // The one-slot form saves a slot when creating a booking and replaces the
  // slot when editing one. Naming the action once ("Save Slot") keeps the
  // button, the form and the validation messages in agreement.
  const slotToggleLabel = editBooking ? "Change slot times" : "Add new slot";
  const slotFormName = editBooking ? "Change slot times" : "Add New Slot";
  const slotFormAction = "Save Slot";

  function overCap(r: RangeSelection): boolean {
    if (isAdmin || effMax === null || isOriginalRange(r)) return false;
    return slotDurationMin(r.startDate, r.startMin, r.endDate, r.endMin) > effMax;
  }
  const hasOverCap = ranges.some((p) => overCap(p.range));

  // Navigation helpers for Previous / Next / Today
  function handlePrev() {
    if (viewMode === "day") {
      const prev = addDays(activeDay, -1);
      setActiveDay(prev);
      setWeekStart(mondayOf(prev));
    } else if (viewMode === "3day") {
      const prev = addDays(activeDay, -3);
      setActiveDay(prev);
      setWeekStart(mondayOf(prev));
    } else {
      const prevWeek = addDays(weekStart, -WEEK_DAYS);
      setWeekStart(prevWeek);
      setActiveDay(prevWeek);
    }
  }

  function handleNext() {
    if (viewMode === "day") {
      const next = addDays(activeDay, 1);
      setActiveDay(next);
      setWeekStart(mondayOf(next));
    } else if (viewMode === "3day") {
      const next = addDays(activeDay, 3);
      setActiveDay(next);
      setWeekStart(mondayOf(next));
    } else {
      const nextWeek = addDays(weekStart, WEEK_DAYS);
      setWeekStart(nextWeek);
      setActiveDay(nextWeek);
    }
  }

  function handleToday() {
    setActiveDay(clock.today);
    setWeekStart(mondayOf(clock.today));
  }


  /** Live (ref-based) versions of the cap checks — state updates are async. */
  function liveOverCap(): boolean {
    return rangesRef.current.some((p) => overCap(p.range));
  }
  function liveAnyLong(): boolean {
    if (effMax === null) return false;
    return rangesRef.current.some(
      (p) =>
        !isOriginalRange(p.range) &&
        slotDurationMin(p.range.startDate, p.range.startMin, p.range.endDate, p.range.endMin) > effMax
    );
  }

  /**
   * Everything that must be true before a booking may be sent, as a
   * human-readable reason (or null when the form is complete).
   *
   * These checks used to live in the confirm button's `disabled` prop, which
   * silently swallowed the click — a slot typed into "Add New Slot" but never
   * added, for example, was left out of the booking without a word.
   */
  function resolveBlocker(): string | null {
    if (isAddingSlot) {
      return `The "${slotFormName}" form is still open — press "${slotFormAction}" in that form to include those times (or Cancel it) before ${editBooking ? "saving" : "confirming"}.`;
    }
    if (rangesRef.current.length === 0) {
      return `No slot selected yet — tap or drag on the calendar, or open "${slotToggleLabel}" and press "${slotFormAction}".`;
    }
    if (liveOverCap()) {
      return `Some selected slots are longer than the ${effMaxLabel} limit — shorten them or split them into shorter slots.`;
    }
    if (liveAnyLong() && !canPoc) {
      return `Bookings longer than ${effMaxLabel} can only be made by the facility POC or an app administrator.`;
    }
    if (isOnBehalf && forUserScope === "INSTITUTE" && !forUserId) {
      return "Choose the institute user you are blocking these slots for before confirming.";
    }
    if (isOnBehalf && forUserScope === "EXTERNAL" && !forExternalName.trim()) {
      return "Enter the external / manual user's name before confirming.";
    }
    if ((liveAnyLong() || isOnBehalf || isLabFacility) && !purpose.trim()) {
      return "A description is required for this booking.";
    }
    const labMissing = labDetailsError(isLabFacility, {
      supervisorUsername: effectiveSupervisorUsername,
      supervisorName: effectiveSupervisorName,
      department: bookingDepartment,
    });
    if (labMissing) return labMissing;
    if (scholarBooker) {
      const scholarMissing = scholarLabDetailsError(true, "SCHOLAR", {
        rollNumber: scholarRollNumber,
      });
      if (scholarMissing) return scholarMissing;
    }
    if (isLabFacility) {
      const hasAttachment = pdf !== null || (!pdfClear && Boolean(existingPdfName));
      if (!hasAttachment) {
        return "Attach the PDF for this lab session before confirming.";
      }
    }
    return null;
  }

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy) return;
    const blocker = resolveBlocker();
    if (blocker) {
      setSuccess(null);
      setSuccessCode(null);
      setError(blocker);
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    setSuccessCode(null);

    // Edit mode: PATCH the single existing booking.
    if (editBooking) {
      const { range } = ranges[0];
      try {
        const wantPdfChange = pdf !== null || pdfClear;
        const payload = wantPdfChange ? new FormData() : null;
        if (payload) {
          payload.set("id", editBooking.id);
          payload.set("startDate", range.startDate);
          payload.set("endDate", range.endDate);
          payload.set("startMin", String(range.startMin));
          payload.set("endMin", String(range.endMin));
          // Always send it: an emptied description must clear the old one.
          payload.set("purpose", purpose.trim());
          payload.set("isPublicPurpose", isPublicPurpose ? "1" : "0");
          payload.set("isPublicAttachment", isPublicAttachment ? "1" : "0");
          payload.set("needAvSupport", needAvSupport ? "1" : "0");
          if (editBooking.version !== undefined) {
            payload.set("expectedVersion", String(editBooking.version));
          }
          if (isLabFacility) {
            payload.set("supervisorUsername", effectiveSupervisorUsername);
            payload.set("supervisorName", effectiveSupervisorName);
            payload.set("department", bookingDepartment);
            if (scholarBooker) {
              payload.set("rollNumber", scholarProfile?.rollNumber ?? "");
              payload.set("natureOfAdmission", scholarProfile?.natureOfAdmission ?? "");
              payload.set("specialization", scholarProfile?.specialization ?? "");
            }
          }
          if (pdfClear && !pdf) payload.set("pdfClear", "1");
          if (pdf) payload.set("pdf", pdf, pdf.name);
        }
        const res = await fetch(apiPath("/api/bookings"), {
          method: "PATCH",
          ...(payload
            ? { body: payload }
            : {
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  id: editBooking.id,
                  startDate: range.startDate,
                  endDate: range.endDate,
                  startMin: range.startMin,
                  endMin: range.endMin,
                  purpose: purpose.trim() || null,
                  isPublicPurpose,
                  isPublicAttachment,
                  needAvSupport,
                  ...(editBooking.version !== undefined ? { expectedVersion: editBooking.version } : {}),
                  ...(isLabFacility
                    ? {
                        supervisorUsername: effectiveSupervisorUsername,
                        supervisorName: effectiveSupervisorName,
                        department: bookingDepartment,
                        ...(scholarBooker
                          ? {
                              rollNumber: scholarProfile?.rollNumber ?? "",
                              natureOfAdmission: scholarProfile?.natureOfAdmission ?? "",
                              specialization: scholarProfile?.specialization ?? "",
                            }
                          : {}),
                      }
                    : {}),
                }),
              }),
        });
        const data = await res.json();
        if (!res.ok) {
          // Someone booked the slot while this user was editing — show the
          // "booked just now" modal instead of a bare inline error.
          if (res.status === 409 && data.conflict) {
            setConflictModal({
              range,
              booker: data.conflict.booker ?? null,
              date: data.conflict.date ?? range.startDate,
              endDate: data.conflict.endDate ?? range.endDate,
              startMin: data.conflict.startMin ?? range.startMin,
              endMin: data.conflict.endMin ?? range.endMin,
            });
            await loadBookings(weekStart);
            setBusy(false);
            return;
          }
          throw new Error(data.error ?? "Could not update the booking");
        }
        setSuccess("Booking updated.");
        setSuccessCode(typeof data.booking?.code === "string" ? data.booking.code : null);
        setBusy(false);
        onEdited?.();
        router.refresh();
        window.setTimeout(() => router.push("/my-bookings"), 800);
        return;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not update the booking");
        setBusy(false);
        return;
      }
    }

    const batchId = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
    const created: string[] = [];
    // Slots handed back as "waiting for approval" rather than confirmed.
    const waiting: string[] = [];
    // References handed back for this submission — only the first slot of the
    // batch carries one; the other slots of the same booking share it.
    const createdCodes: string[] = [];
    const failed: string[] = [];
    let conflictHit: ConflictInfo | null = null;
    for (let i = 0; i < ranges.length; i++) {
      const { range } = ranges[i];
      const form = new FormData();
      form.set("facilityId", facility.id);
      form.set("batchId", batchId);
      form.set("startDate", range.startDate);
      form.set("endDate", range.endDate);
      form.set("startMin", String(range.startMin));
      form.set("endMin", String(range.endMin));
      if (purpose.trim()) form.set("purpose", purpose.trim());
      form.set("isPublicPurpose", isPublicPurpose ? "1" : "0");
      form.set("isPublicAttachment", isPublicAttachment ? "1" : "0");
      form.set("needAvSupport", needAvSupport ? "1" : "0");
      // LAB facilities: the supervisor and the department travel with every slot
      // of the submission.
      if (isLabFacility) {
        form.set("supervisorUsername", effectiveSupervisorUsername);
        form.set("supervisorName", effectiveSupervisorName);
        form.set("department", bookingDepartment);
        if (isOnBehalf && forUserScope === "EXTERNAL") {
          if (manualRollNumber.trim()) form.set("rollNumber", manualRollNumber.trim());
          if (manualNatureOfAdmission.trim()) form.set("natureOfAdmission", manualNatureOfAdmission.trim());
          if (manualSpecialization.trim()) form.set("specialization", manualSpecialization.trim());
        } else if (scholarBooker) {
          form.set("rollNumber", scholarProfile?.rollNumber ?? "");
          form.set("natureOfAdmission", scholarProfile?.natureOfAdmission ?? "");
          form.set("specialization", scholarProfile?.specialization ?? "");
        }
      }
      if (isOnBehalf) {
        form.set("forUserScope", forUserScope);
        if (forUserScope === "INSTITUTE" && forUserId) {
          form.set("forUserId", forUserId);
        } else if (forUserScope === "EXTERNAL" && forExternalName.trim()) {
          form.set("forExternalName", forExternalName.trim());
        }
      }
      if (pdf) form.set("pdf", pdf, pdf.name);
      try {
        const res = await fetch(apiPath("/api/bookings"), { method: "POST", body: form });
        const data = await res.json();
        if (res.ok) {
          created.push(data.booking?.id ?? "");
          if (data.booking?.status === "PENDING_APPROVAL") waiting.push(data.booking?.id ?? "");
          if (typeof data.booking?.code === "string" && data.booking.code) {
            createdCodes.push(data.booking.code);
          }
          continue;
        }
        if (res.status === 409) {
          // Lost the race: someone booked this slot while the form was open.
          conflictHit = {
            range,
            booker: data.conflict?.booker ?? null,
            date: data.conflict?.date ?? range.startDate,
            endDate: data.conflict?.endDate ?? range.endDate,
            startMin: data.conflict?.startMin ?? range.startMin,
            endMin: data.conflict?.endMin ?? range.endMin,
          };
          // Keep the conflicting slot plus the not-yet-tried ones so the user
          // can refresh availability and retry; already-booked ones are dropped.
          applyRanges(ranges.slice(i));
          break;
        }
        failed.push(data.error ?? "Could not create the booking");
      } catch {
        failed.push("Network error while creating a booking");
      }
    }

    if (conflictHit) {
      setConflictModal(conflictHit);
      await loadBookings(weekStart);
      setBusy(false);
      return;
    }

    if (created.length > 0) {
      setSuccessCode(createdCodes[0] ?? null);
      const outcome =
        waiting.length === 0
          ? "confirmed"
          : waiting.length === created.length
            ? "requested — waiting for the approval person to confirm"
            : `confirmed, ${waiting.length} waiting for approval`;
      setSuccess(
        `${created.length} booking${created.length === 1 ? "" : "s"} ${outcome}${
          failed.length > 0 ? ` — ${failed.length} failed` : ""
        }.`
      );
    }
    if (failed.length > 0 && created.length === 0) {
      setError(failed.join(" · "));
    }
    setPurpose("");
    setNeedAvSupport(false);
    setPdf(null);
    setPdfName("");
    setPdfClear(false);
    setForUserId("");
    setForPrimaryRole(null);
    setForProfile(null);
    setForQuery("");
    setForResults([]);
    applyRanges([]);
    await loadBookings(weekStart);
    setBusy(false);
  }

  return (
    <div className="min-w-0 max-w-full overflow-x-hidden">
      {/* Day's schedule chips */}
      <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
        <Badge variant="secondary" className="gap-1 font-medium">
          <span>Today: {clock.today}</span>
        </Badge>
        {todaySlots.length > 0 ? (
          todaySlots.map((s) => (
            <Badge
              key={s.id}
              variant="outline"
              className={
                s.status === "PENDING_APPROVAL"
                  ? "gap-1.5 text-amber-800 border-amber-400 border-dashed bg-amber-50"
                  : "gap-1.5 text-red-700 border-red-300 bg-red-50"
              }
              title={
                s.forName
                  ? `Blocked for ${s.forName} (@${s.forUsername || "—"} · ${s.forPrimaryRole || "User"}) by ${s.bookerName} (@${s.bookerUsername || "—"} · ${s.bookerPrimaryRole || "User"})${s.needAvSupport ? " · AV Support Requested" : ""}`
                  : `Booked by ${s.bookerName} (@${s.bookerUsername || "—"} · ${s.bookerPrimaryRole || "User"})${s.needAvSupport ? " · AV Support Requested" : ""}`
              }
            >
              <span>
                {fmtMin(s.startMin)}–{fmtMin(s.endMin)} IST ·{" "}
                {s.forName ? `${s.forName} (@${s.forUsername || "—"})` : `${s.bookerName} (@${s.bookerUsername || "—"})`}
              </span>
              {s.needAvSupport && (
                <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-amber-200 text-amber-900 font-bold text-[10px]">
                  <Headphones className="h-2.5 w-2.5" /> AV
                </span>
              )}
              {s.status === "PENDING_APPROVAL" && (
                <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-amber-200 text-amber-900 font-bold text-[10px]">
                  Awaiting approval
                </span>
              )}
            </Badge>
          ))
        ) : (
          <span className="text-xs text-muted-foreground">No bookings today</span>
        )}
      </div>

      {!eligible && (
        <div
          className={
            deniedByOverride
              ? "mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800"
              : "mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800"
          }
        >
          {deniedByOverride
            ? "Your booking access for this facility has been restricted by the app administrator. You cannot book slots or block slots for other users here."
            : `This facility is restricted to specific primary roles. Your role (${me.primaryRole ? primaryRoleLabel(me.primaryRole) : "not set"}) is not in the allowed list.${canBlockFor ? " As the POC of this facility you can still block a slot for an eligible user." : ""}`}
        </div>
      )}

      <div className="mt-4 space-y-4 min-w-0 max-w-full">
        <Card className="shadow-sm min-w-0">
          <CardContent className="p-3 sm:p-4 space-y-3 min-w-0">
            {/* Calendar Controls Toolbar */}
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between border-b pb-3 min-w-0">
              {/* Row 1 on mobile: Navigation + Current Date Heading */}
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <div className="flex items-center gap-1 min-w-0">
                  <Button variant="outline" size="icon" className="h-8 w-8 shrink-0" onClick={handlePrev} title="Previous">
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Button variant="outline" size="icon" className="h-8 w-8 shrink-0" onClick={handleNext} title="Next">
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="sm" className="h-8 px-2 text-xs shrink-0" onClick={handleToday}>
                    Today
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs sm:text-sm font-semibold text-foreground min-w-0">
                  {viewMode === "day" && <span>{fmtDateHeading(activeDay)}</span>}
                  {viewMode === "3day" && (
                    <span>
                      {fmtDateHeading(activeDay).split(",")[1]?.trim() ?? activeDay} —{" "}
                      {fmtDateHeading(addDays(activeDay, 2)).split(",")[1]?.trim() ?? addDays(activeDay, 2)}
                    </span>
                  )}
                  {viewMode === "week" && (
                    <span>
                      {weekDays[0]} — {weekDays[weekDays.length - 1]}
                    </span>
                  )}
                  {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
                </div>
              </div>

              {/* Row 2 on mobile: Quick Add Button + View Mode Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2 w-full sm:w-auto sm:justify-end sm:ml-auto min-w-0">
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  className="h-8 gap-1.5 text-xs font-semibold px-3 shadow-xs shrink-0"
                  onClick={() => setShowQuickAdd(true)}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add by time</span>
                </Button>

                <div className="flex items-center rounded-lg border bg-muted/50 p-0.5 text-xs max-w-full overflow-x-auto">
                  <Button
                    type="button"
                    variant={viewMode === "day" ? "secondary" : "ghost"}
                    size="sm"
                    className="h-7 px-2.5 text-xs shrink-0"
                    onClick={() => setViewMode("day")}
                  >
                    1 Day
                  </Button>
                  <Button
                    type="button"
                    variant={viewMode === "3day" ? "secondary" : "ghost"}
                    size="sm"
                    className="h-7 px-2.5 text-xs shrink-0"
                    onClick={() => setViewMode("3day")}
                  >
                    3 Days
                  </Button>
                  <Button
                    type="button"
                    variant={viewMode === "week" ? "secondary" : "ghost"}
                    size="sm"
                    className="h-7 px-2.5 text-xs shrink-0"
                    onClick={() => setViewMode("week")}
                  >
                    Week
                  </Button>
                </div>
              </div>
            </div>


            {rejectMsg && (
              <div className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 shadow-xs animate-in fade-in slide-in-from-top-1 duration-200">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                <span className="font-medium">{rejectMsg}</span>
              </div>
            )}

            <TimeGrid
              days={displayedDays}
              openMin={availability.openMin}
              closeMin={availability.closeMin}
              closedDays={displayedDays.filter(
                (d) =>
                  availability.closedDates.includes(d) ||
                  availability.closedWeekdays.includes(weekdayOf(d))
              )}
              dayWindows={availability.dayWindows}
              bookings={bookings}
              committed={ranges.map((p) => p.range)}
              onCommit={commitRange}
              ignoreBookingId={editBooking?.id ?? null}
              onUpdateRange={(index, range) => {
                const target = rangesRef.current[index];
                if (!target) return null;
                return updateRange(target.id, range);
              }}
              onRemoveRange={(index) => {
                const target = rangesRef.current[index];
                if (target) removeRange(target.id);
              }}
              onReject={rejectRange}
              nowMin={clock.nowMin}
              todayKey={clock.today}
              maxHeight="min(58vh, 480px)"
              onAutoAdvance={(delta) => {
                const nextWeek = addDays(weekStart, delta);
                setWeekStart(nextWeek);
                setActiveDay(nextWeek);
              }}
              focus={focusReq}
            />

            <p className="text-[11px] text-muted-foreground">
              Tip: Tap any slot cell to select it. Tap adjacent slots to extend. On desktop, drag across
              hours to select a range. Swipe or use the scroll bars / buttons to move around the calendar.
              On a selected (blue) slot, drag its middle to move it, or its top / bottom edge to shorten
              or extend it — a live tooltip follows your finger, so the same gesture works with a mouse
              and on a phone. On mobile phones, switch to <strong>1 Day</strong> view for full-width time
              slots.
            </p>
          </CardContent>
        </Card>

        {/* Selected slots summary — always on screen so the slot list and the
            "Add new slot" button are reachable without using the calendar. */}
        <Card className="shadow-sm min-w-0">
          <CardContent className="p-3 sm:p-4 min-w-0">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <h4 className="text-sm font-semibold">Selected slots ({ranges.length})</h4>
                  {hasOverCap && (
                    <span className="text-xs text-red-600 font-medium">Some slots exceed the {effMaxLabel} limit</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs flex items-center gap-1 border-primary/40 text-primary hover:bg-primary/10"
                    onClick={() => setIsAddingSlot((prev) => !prev)}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isAddingSlot ? "Close slot form" : slotToggleLabel}</span>
                  </Button>
                  {ranges.length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs text-red-600 hover:text-red-700 hover:bg-red-50"
                      onClick={() => applyRanges([])}
                    >
                      Clear all
                    </Button>
                  )}
                </div>
              </div>

              {/* Inline Add New Slot form with the same selected slot interface */}
              {isAddingSlot && (
                <div className="mb-3">
                  <AddNewSlotInlineRow
                    initialDate={activeDay}
                    todayKey={clock.today}
                    nowMin={clock.nowMin}
                    bookings={otherBookings}
                    pendingRanges={editBooking ? [] : ranges.map((p) => p.range)}
                    heading={slotFormName}
                    submitLabel={slotFormAction}
                    onAdd={(newRange) => {
                      // Leave the form open (with the typed times) if the slot is
                      // rejected, so nothing the user entered is lost.
                      if (!commitRange(newRange)) return false;
                      setError(null);
                      setIsAddingSlot(false);
                      return true;
                    }}
                    onCancel={() => setIsAddingSlot(false)}
                  />
                </div>
              )}

              {isAddingSlot && (
                <p className="mb-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900">
                  Those times are not part of the booking until you press <strong>{slotFormAction}</strong>. If you
                  confirm while this form is open, you will be asked to add or cancel it first.
                </p>
              )}

              {ranges.length === 0 && (
                <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">
                  No slots selected yet. Tap or drag on the calendar above, or use{" "}
                  <strong>Add new slot</strong> to type the times directly.
                </p>
              )}

              <div className="flex flex-col gap-2">
                {ranges.map(({ id, range }) => {
                  const dur = slotDurationMin(range.startDate, range.startMin, range.endDate, range.endMin);
                  const long = effMax !== null ? dur > effMax : false;
                  const cap = overCap(range);
                  return (
                    <RangeRow
                      key={id}
                      range={range}
                      dur={dur}
                      long={long}
                      cap={cap}
                      effMaxLabel={effMaxLabel}
                      forOther={forOther}
                      onRemove={() => removeRange(id)}
                      onSave={(next) => updateRange(id, next)}
                      onLocate={() => {
                        setActiveDay(range.startDate);
                        setWeekStart(mondayOf(range.startDate));
                        setFocusReq({ range, nonce: ++focusNonce.current });
                      }}
                    />
                  );
                })}
              </div>

              {!isAddingSlot && !editBooking && ranges.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full mt-2 border-dashed border-primary/40 text-primary hover:bg-primary/5 text-xs flex items-center justify-center gap-1 h-8"
                  onClick={() => setIsAddingSlot(true)}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add another slot</span>
                </Button>
              )}

              <p className="mt-3 text-xs text-muted-foreground">
                Drag the middle of a selected slot on the calendar to move it, or its top / bottom edge to shorten
                or extend it — the live tooltip shows the new time and duration. The pencil icon fine-tunes
                From / To times and the crosshair scrolls the calendar to it.
              </p>
            </CardContent>
          </Card>

        {/* Booking details */}
        <Card className="shadow-sm min-w-0">
          <CardContent className="p-3 sm:p-4 space-y-4 min-w-0">
            {!editBooking && canBlockFor && (
              <label className="flex items-center gap-2 text-sm font-medium">
                <Checkbox checked={forOther} onCheckedChange={(v) => setForOther(v === true)} />
                Block these slots for another user
              </label>
            )}

            {forOther && (
              <div className="grid gap-3 rounded-md border bg-muted/20 p-3">
                <div className="flex flex-wrap items-center gap-4">
                  <Label className="text-xs font-semibold">User type:</Label>
                  <label className="flex cursor-pointer items-center gap-1.5 text-sm">
                    <input
                      type="radio"
                      name={`for-scope-${facility.id}`}
                      checked={forUserScope === "INSTITUTE"}
                      onChange={() => setForUserScope("INSTITUTE")}
                    />
                    Institute user
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 text-sm">
                    <input
                      type="radio"
                      name={`for-scope-${facility.id}`}
                      checked={forUserScope === "EXTERNAL"}
                      onChange={() => {
                        setForUserScope("EXTERNAL");
                        setForUserId("");
                        setForPrimaryRole(null);
                        setForProfile(null);
                      }}
                    />
                    External / Manual user
                  </label>
                </div>

                {forUserScope === "INSTITUTE" ? (
                  <div className="max-w-md">
                    <Label>Book for (search name or username)</Label>
                    <Input
                      value={forQuery}
                      placeholder="e.g. sanyasi or Sanyasi Naidu"
                      className="mt-1 bg-background"
                      onChange={(e) => {
                        setForQuery(e.target.value);
                        setForUserId("");
                        setForPrimaryRole(null);
                        setForProfile(null);
                        void searchUsers(e.target.value);
                      }}
                    />
                    {forResults.length > 0 && (
                      <div className="mt-2 flex flex-col gap-1 max-h-48 overflow-y-auto rounded-md border p-1 bg-card shadow-sm">
                        {forResults.map((u) => (
                          <Button
                            key={u.id}
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="justify-start text-xs"
                            onClick={() => {
                              setForUserId(u.id);
                              setForPrimaryRole(u.primaryRole ?? null);
                              setForProfile(
                                u.primaryRole === "SCHOLAR"
                                  ? {
                                      rollNumber: u.rollNo ?? null,
                                      department: u.departmentName ?? null,
                                      natureOfAdmission: u.natureOfAdmission ?? null,
                                      specialization: u.discipline ?? null,
                                    }
                                  : null
                              );
                              setForQuery(`${u.name} (@${u.username})`);
                              setForResults([]);
                            }}
                          >
                            {u.name} (@{u.username})
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 max-w-2xl">
                    <div className="grid gap-1 sm:col-span-2">
                      <Label htmlFor={`ext-name-${facility.id}`}>External / Manual user name *</Label>
                      <Input
                        id={`ext-name-${facility.id}`}
                        value={forExternalName}
                        placeholder="Enter full name (e.g. Dr. Ramesh / External visitor)"
                        className="bg-background"
                        onChange={(e) => setForExternalName(e.target.value)}
                      />
                    </div>
                    {isLabFacility && (
                      <>
                        <div className="grid gap-1">
                          <Label htmlFor={`ext-roll-${facility.id}`} className="text-xs">
                            Roll number (optional)
                          </Label>
                          <Input
                            id={`ext-roll-${facility.id}`}
                            value={manualRollNumber}
                            placeholder="Optional"
                            className="h-8 bg-background text-xs"
                            onChange={(e) => setManualRollNumber(e.target.value)}
                          />
                        </div>
                        <div className="grid gap-1">
                          <Label htmlFor={`ext-nature-${facility.id}`} className="text-xs">
                            Nature of admission (optional)
                          </Label>
                          <Input
                            id={`ext-nature-${facility.id}`}
                            value={manualNatureOfAdmission}
                            placeholder="Optional"
                            className="h-8 bg-background text-xs"
                            onChange={(e) => setManualNatureOfAdmission(e.target.value)}
                          />
                        </div>
                        <div className="grid gap-1 sm:col-span-2">
                          <Label htmlFor={`ext-spec-${facility.id}`} className="text-xs">
                            Specialization / Affiliation (optional)
                          </Label>
                          <Input
                            id={`ext-spec-${facility.id}`}
                            value={manualSpecialization}
                            placeholder="Optional"
                            className="h-8 bg-background text-xs"
                            onChange={(e) => setManualSpecialization(e.target.value)}
                          />
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {isLabFacility && (
              <div className="grid gap-3 rounded-md border border-sky-300 bg-sky-50/70 p-3">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <Badge
                    variant="outline"
                    className="border-sky-400 bg-sky-50 text-sky-900 text-[11px]"
                  >
                    LAB
                  </Badge>
                  {scholarBooker
                    ? "Lab session details — the supervisor is required"
                    : "Lab session details — both are required"}
                </div>

                <div className="grid gap-1.5 max-w-md">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={isOtherFaculty ? "lab-supervisor-other" : "lab-supervisor"}>
                      Supervisor (faculty)
                    </Label>
                    {isOtherFaculty && (
                      <button
                        type="button"
                        className="text-xs text-primary hover:underline"
                        onClick={() => {
                          setIsOtherFaculty(false);
                          setOtherFacultyName("");
                        }}
                      >
                        ← Search faculty list
                      </button>
                    )}
                  </div>
                  {!isOtherFaculty ? (
                    <>
                      <Input
                        id="lab-supervisor"
                        value={supervisorQuery}
                        placeholder="Search a faculty member by name or username"
                        autoComplete="off"
                        onChange={(e) => {
                          setSupervisorQuery(e.target.value);
                          setSupervisor(null);
                          void searchSupervisors(e.target.value);
                        }}
                      />
                      {(supervisorResults.length > 0 || (supervisorQuery.trim().length > 0 && !supervisor)) && (
                        <div className="mt-1 flex max-h-52 flex-col gap-1 overflow-y-auto rounded-md border bg-card p-1 shadow-sm">
                          {supervisorResults.map((u) => (
                            <Button
                              key={u.id}
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="justify-start text-xs"
                              onClick={() => {
                                setSupervisor({ username: u.username, name: u.name });
                                setSupervisorQuery(`${u.name} (@${u.username})`);
                                setSupervisorResults([]);
                                if (u.departmentName && !scholarBooker) {
                                  setDepartment((prev) => prev || u.departmentName!);
                                }
                              }}
                            >
                              {u.name} (@{u.username})
                              {u.departmentName ? (
                                <span className="ml-1 text-muted-foreground">· {u.departmentName}</span>
                              ) : null}
                            </Button>
                          ))}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="justify-start border-t pt-1.5 text-xs font-medium text-primary"
                            onClick={() => {
                              const typed = supervisorQuery.trim();
                              setIsOtherFaculty(true);
                              setSupervisor(null);
                              setSupervisorResults([]);
                              if (typed && !typed.includes("(@")) {
                                setOtherFacultyName(typed);
                              }
                            }}
                          >
                            Other faculty — enter name manually
                          </Button>
                        </div>
                      )}
                      {supervisor ? (
                        <span className="text-[11px] font-medium text-emerald-700">
                          Supervisor: {supervisor.name} (@{supervisor.username})
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <Input
                        id="lab-supervisor-other"
                        value={otherFacultyName}
                        placeholder="Enter faculty name (e.g. Prof. A. K. Sharma)"
                        autoComplete="off"
                        onChange={(e) => setOtherFacultyName(e.target.value)}
                      />
                      {otherFacultyName.trim() ? (
                        <span className="text-[11px] font-medium text-emerald-700">
                          Supervisor: {otherFacultyName.trim()} (Other faculty)
                        </span>
                      ) : null}
                    </>
                  )}
                </div>

                {scholarBooker && forUserScope !== "EXTERNAL" ? (
                  <div className="grid gap-2 rounded-md border border-sky-200 bg-white/70 p-3 sm:grid-cols-2">
                    {[
                      { id: "lab-roll", label: "Roll number", value: scholarProfile?.rollNumber },
                      { id: "lab-department", label: "Department", value: scholarProfile?.department },
                      {
                        id: "lab-nature",
                        label: "Nature of admission",
                        value: scholarProfile?.natureOfAdmission,
                      },
                      {
                        id: "lab-specialization",
                        label: "Choice of specialization",
                        value: scholarProfile?.specialization,
                      },
                    ].map((f) => (
                      <div key={f.id} className="grid gap-1">
                        <Label htmlFor={f.id} className="text-[11px] text-sky-900">
                          {f.label}
                        </Label>
                        <Input
                          id={f.id}
                          value={f.value || "—"}
                          readOnly
                          tabIndex={-1}
                          className="h-8 bg-muted/60 text-xs"
                        />
                      </div>
                    ))}
                    <p className="text-[11px] text-sky-900 sm:col-span-2">
                      These details come from the central registry and cannot be edited here.
                    </p>
                  </div>
                ) : (
                  <div className="grid gap-1 max-w-md">
                    <Label htmlFor="lab-department">Department</Label>
                    {departments.length > 0 ? (
                      <Select value={department} onValueChange={setDepartment}>
                        <SelectTrigger id="lab-department">
                          <SelectValue placeholder="Choose the department" />
                        </SelectTrigger>
                        <SelectContent>
                          {departments.map((d) => (
                            <SelectItem key={d} value={d}>
                              {d}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        id="lab-department"
                        value={department}
                        placeholder="Type the department"
                        onChange={(e) => setDepartment(e.target.value)}
                      />
                    )}
                  </div>
                )}

                <p className="text-[11px] text-sky-900">
                  The supervisor is the faculty member responsible for the lab session; the department
                  is whose work it belongs to. Both are shown to this facility&apos;s approval people
                  and on the bookings dashboard, and both appear in the CSV export.
                  {scholarBooker && forUserScope !== "EXTERNAL"
                    ? " The scholar's roll number, department, nature of admission and specialization are filled in from the central registry."
                    : ""}
                </p>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor={`purpose-${facility.id}`}>
                  Description {needPurpose ? "(required)" : "(optional)"}
                </Label>
                <Textarea
                  id={`purpose-${facility.id}`}
                  rows={3}
                  className="mt-1"
                  placeholder={needPurpose ? "Describe the purpose of these bookings" : "Optional — e.g. weekly staff meeting"}
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                />
                <div className="mt-2.5 flex items-start gap-2">
                  <Checkbox
                    id={`public-purpose-${facility.id}`}
                    checked={!isPublicPurpose}
                    onCheckedChange={(v) => setIsPublicPurpose(v !== true)}
                  />
                  <div className="grid gap-0.5 leading-none">
                    <Label htmlFor={`public-purpose-${facility.id}`} className="text-xs font-medium cursor-pointer">
                      Hide description from everyone
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      By default the description is visible to everyone on the calendar. Tick this to
                      restrict it to you, facility POCs, and app administrators.
                    </p>
                  </div>
                </div>
              </div>
              <div>
                <Label>Attachment (PDF, max 1 MB)</Label>
                <Input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="mt-1"
                  onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  {isLabFacility
                    ? "Required for a LAB facility — applies to all slots in this booking"
                    : editBooking
                      ? "Optional"
                      : "Optional — applies to all slots in this booking"}
                </p>
                <div className="flex flex-wrap items-center gap-2 mt-1.5">
                  {pdfName && (
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground font-medium">
                      <Paperclip className="h-3 w-3" /> {pdfName}
                    </span>
                  )}
                  {!pdfName && existingPdfName && editBooking && (
                    <span className="inline-flex items-center gap-2 text-xs">
                      <a
                        href={apiPath("/api/bookings/" + editBooking.id + "/pdf")}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
                      >
                        <Paperclip className="h-3 w-3" /> {existingPdfName}
                      </a>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-1.5 text-[11px] text-red-600 hover:text-red-700"
                        onClick={() => {
                          setPdfClear(true);
                          setPdf(null);
                          setPdfName("");
                        }}
                      >
                        Remove
                      </Button>
                    </span>
                  )}
                  {pdfClear && !pdfName && (
                    <span className="text-xs font-medium text-red-600">
                      Current attachment will be removed when you save.
                    </span>
                  )}
                </div>

                <div className="mt-2.5 flex items-start gap-2">
                  <Checkbox
                    id={`public-attachment-${facility.id}`}
                    checked={!isPublicAttachment}
                    onCheckedChange={(v) => setIsPublicAttachment(v !== true)}
                  />
                  <div className="grid gap-0.5 leading-none">
                    <Label htmlFor={`public-attachment-${facility.id}`} className="text-xs font-medium cursor-pointer">
                      Hide attachment from everyone
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      By default the attachment can be downloaded by everyone who can see the calendar.
                      Tick this to restrict it to you, facility POCs, and app administrators.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* AV Technician Support Checkbox - Only shown if enabled by App Admin for this facility */}
            {facility.hasAvSupport && (
              <div className="rounded-lg border-2 border-amber-300/80 bg-amber-50/70 p-3.5 flex items-start gap-3 shadow-xs animate-in fade-in duration-200">
                <Checkbox
                  id={`av-support-${facility.id}`}
                  checked={avRequired ? true : needAvSupport}
                  disabled={avRequired}
                  onCheckedChange={(v) => {
                    if (avRequired) return;
                    setNeedAvSupport(v === true);
                  }}
                  className="mt-0.5 border-amber-400 data-[state=checked]:bg-amber-600 data-[state=checked]:border-amber-600"
                />
                <div className="grid gap-0.5 leading-none">
                  <Label htmlFor={`av-support-${facility.id}`} className="text-xs font-bold text-amber-950 cursor-pointer flex flex-wrap items-center gap-1.5">
                    <Headphones className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                    <span>Need AV Technician Support during this slot</span>
                    <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 border-amber-400 bg-amber-100 text-amber-900 font-medium">
                      Public Notice
                    </Badge>
                  </Label>
                  <p className="text-[11px] text-amber-800 leading-relaxed mt-0.5">
                    {avRequired ? (
                      <>
                        <strong>This facility always requires AV support.</strong> Every booking on it
                        carries the AV Support indicator so the AV technicians are notified and ready
                        to assist during your session.
                      </>
                    ) : (
                      <>
                        Checking this adds an <strong>AV Support</strong> indicator visible to everyone on the calendar so AV technicians are notified and ready to assist during your session.
                      </>
                    )}
                  </p>
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
            )}
            {success && (
              <div className="rounded-md border border-green-300 bg-green-50 px-3 py-2.5 text-sm text-green-800">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />
                  <div className="min-w-0">
                    <p className="font-medium">{success}</p>
                    {successCode && (
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <span className="text-xs text-green-700">Booking ID</span>
                        <span className="rounded border border-green-300 bg-white px-1.5 py-0.5 font-mono text-xs font-semibold text-green-900">
                          {successCode}
                        </span>
                        <span className="text-xs text-green-700">keep this to follow up later</span>
                      </div>
                    )}
                    <a
                      href={apiPath("/my-bookings")}
                      className="mt-1.5 inline-block text-xs font-semibold text-green-800 underline underline-offset-2"
                    >
                      Show it in My Bookings →
                    </a>
                  </div>
                </div>
              </div>
            )}

            {needsApproval && (
              <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <strong className="font-semibold">
                  {approverNames.length > 0
                    ? `Approval of ${approverNames.join(", ")} is required on this facility.`
                    : "This facility requires an approval."}
                </strong>{" "}
                Your slot is SUBMITTED AS A REQUEST (amber “Awaiting approval” on the calendar)
                instead of being confirmed. It is held for you, nobody else can take it, and it is
                confirmed only when {approverNames.length > 0 ? `${approverNames.join(" or ")} or a POC` : "the facility's approval person"} confirms
                it. The approval person is emailed the moment you submit, and you are emailed the
                decision — a declined request frees the slot again.
              </div>
            )}

            {directBooker && (
              <div className="rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                <strong className="font-semibold">You book this facility directly.</strong> As an app admin or
                one of its approval people, your own slot — and any slot you block for somebody else — is
                confirmed immediately and never waits for an approval. Every other user&apos;s booking on this
                facility is held as a request until an approval person decides on it; those requests are
                waiting for you on the Approvals page.
              </div>
            )}

            {!isFullDay(availability) && (
              <div className="rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                <strong className="font-semibold">Bookable hours:</strong>{" "}
                {availabilityLines(availability).join(" · ")}
                {canManage && (
                  <span className="block text-[11px] text-sky-800 mt-0.5">
                    You can change these on the{" "}
                    <a href={apiPath("/availability")} className="font-semibold underline underline-offset-2">
                      Facility Availability
                    </a>{" "}
                    page.
                  </span>
                )}
              </div>
            )}

            {/* Not `disabled` for missing fields: the click must explain what is
                missing (see resolveBlocker) rather than do nothing. */}
            <Button
              type="button"
              className="w-full sm:w-auto sm:min-w-[240px]"
              onClick={submit}
              disabled={busy || (!editBooking && !eligible && !canBlockFor)}
            >
              {busy
                ? "Saving…"
                : editBooking
                  ? "Save changes"
                  : needsApproval
                    ? `Submit the request${ranges.length > 1 ? ` · ${ranges.length} slots` : ""}`
                    : `Confirm ${ranges.length > 1 ? `${ranges.length} slots` : "booking"}`}
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Quick Add Slot Modal */}
      <QuickAddSlotDialog
        open={showQuickAdd}
        onOpenChange={setShowQuickAdd}
        initialDate={activeDay}
        todayKey={clock.today}
        nowMin={clock.nowMin}
        bookings={otherBookings}
        pendingRanges={editBooking ? [] : rangesRef.current.map((p) => p.range)}
        onAddSlot={(range) => {
          if (!commitRange(range)) return false;
          setActiveDay(range.startDate);
          setWeekStart(mondayOf(range.startDate));
          return true;
        }}
      />

      {/* "Booked just now" race-conflict modal */}
      <Dialog open={conflictModal !== null} onOpenChange={(o) => { if (!o) setConflictModal(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <AlertTriangle className="h-5 w-5" />
              Slot booked just now
            </DialogTitle>
            <DialogDescription>
              Someone else booked this slot while you were completing your booking.
            </DialogDescription>
          </DialogHeader>
          {conflictModal && (
            <div className="space-y-2 py-1 text-sm">
              <p>
                The slot{" "}
                <span className="font-semibold">
                  {fmtSlotRange(conflictModal.range.startDate, conflictModal.range.startMin, conflictModal.range.endDate, conflictModal.range.endMin)}
                </span>{" "}
                is no longer available.
              </p>
              {conflictModal.booker && (
                <p>
                  It was booked just now by{" "}
                  <span className="font-semibold">{conflictModal.booker}</span>{" "}
                  ({fmtSlotRange(conflictModal.date, conflictModal.startMin, conflictModal.endDate, conflictModal.endMin)}).
                </p>
              )}
              <p className="text-muted-foreground">
                Please refresh to get the latest slot availability, then pick a free slot.
              </p>
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => setConflictModal(null)}>
              Close
            </Button>
            <Button
              type="button"
              onClick={async () => {
                setConflictModal(null);
                await loadBookings(weekStart);
              }}
            >
              Refresh availability
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Inline form to add a new slot directly from the selected slots section. */
function AddNewSlotInlineRow({
  initialDate,
  todayKey,
  nowMin,
  bookings,
  pendingRanges,
  onAdd,
  onCancel,
  heading = "Add New Slot",
  submitLabel = "Save Slot",
}: {
  initialDate?: string;
  todayKey: string;
  nowMin: number;
  bookings: BookingBlock[];
  pendingRanges: RangeSelection[];
  /** false = the slot was rejected upstream; keep the form (and its values) open. */
  onAdd: (range: RangeSelection) => boolean;
  onCancel: () => void;
  heading?: string;
  submitLabel?: string;
}) {
  const defaultDate = initialDate || todayKey;
  const [startDate, setStartDate] = useState(defaultDate);
  const [endDate, setEndDate] = useState(defaultDate);

  // Suggested next nearest hour in the future
  const nextHour = Math.min(23, Math.max(8, Math.ceil((nowMin + 15) / 60)));
  const [startTime, setStartTime] = useState(`${String(nextHour).padStart(2, "0")}:00`);
  const [endTime, setEndTime] = useState(`${String(Math.min(24, nextHour + 1)).padStart(2, "0")}:00`);
  const [err, setErr] = useState<string | null>(null);

  const calcDur = useMemo(() => {
    const sT = parseTime(startTime);
    const eT = parseTime(endTime);
    if (sT === null || eT === null) return 0;
    const sAbs = slotIndex(startDate, sT);
    let eAbs = slotIndex(endDate, eT);
    if (eT === 0 && endDate === addDays(startDate, 1)) {
      eAbs = slotIndex(startDate, 1440);
    }
    return Math.max(0, eAbs - sAbs);
  }, [startDate, startTime, endDate, endTime]);

  function applyPreset(minutes: number) {
    const sT = parseTime(startTime);
    if (sT === null) return;
    const endAbs = slotIndex(startDate, sT) + minutes;
    const newEndDt = new Date(endAbs * 60000).toISOString().slice(0, 10);
    const newEMin = endAbs % 1440;
    setEndDate(newEndDt);
    setEndTime(fmtMin(newEMin));
    setErr(null);
  }

  function handleAdd() {
    const sT = parseTime(startTime);
    const eT = parseTime(endTime);
    if (sT == null || eT == null) {
      setErr("Enter valid times in HH:MM format.");
      return;
    }
    if (endDate < startDate) {
      setErr("End date cannot be before start date.");
      return;
    }
    const sAbs = slotIndex(startDate, sT);
    let eAbs = slotIndex(endDate, eT);
    if (eT === 0 && endDate === addDays(startDate, 1)) {
      eAbs = slotIndex(startDate, 1440);
    }
    if (eAbs <= sAbs) {
      setErr("End time must be after start time.");
      return;
    }
    if (sAbs <= slotIndex(todayKey, nowMin)) {
      setErr("Selected start time must be in the future.");
      return;
    }
    const range: RangeSelection = {
      startDate,
      startMin: sT,
      endDate,
      endMin: eT === 0 && endDate === addDays(startDate, 1) ? 1440 : eT,
    };
    const [s, e] = absMin(range);
    const overlapsBooked = bookings.some((b) => s < slotIndex(b.endDate, b.endMin) && e > slotIndex(b.startDate, b.startMin));
    if (overlapsBooked) {
      setErr("That time slot overlaps an already-booked slot.");
      return;
    }
    if (pendingRanges.some((p) => rangesOverlapStrict(p, range))) {
      setErr("That time slot overlaps one you already selected for this booking.");
      return;
    }
    setErr(null);
    // A rejected slot (e.g. it overlaps one already added) must not close the
    // form — the typed times stay on screen so they can be corrected.
    if (!onAdd(range)) return;
  }

  return (
    <div className="rounded-md border-2 border-primary/40 bg-primary/5 p-3 space-y-2.5 shadow-xs animate-in fade-in duration-150">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-primary flex items-center gap-1">
          <Plus className="h-3.5 w-3.5" />
          <span>{heading}</span>
        </span>
        <span className="text-xs font-semibold px-2 py-0.5 rounded bg-primary text-white">
          Duration: {calcDur > 0 ? fmtDuration(calcDur) : "—"}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div>
          <Label className="text-[10px] uppercase font-semibold text-muted-foreground">From date</Label>
          <DatePicker
            value={startDate}
            onChange={(d) => {
              setStartDate(d);
              if (endDate < d) setEndDate(d);
              setErr(null);
            }}
            className="w-full mt-1"
          />
        </div>
        <div>
          <Label className="text-[10px] uppercase font-semibold text-muted-foreground">From time (IST)</Label>
          <Input
            type="time"
            value={startTime}
            onChange={(e) => {
              setStartTime(e.target.value);
              setErr(null);
            }}
            className="h-8 text-xs mt-1"
          />
        </div>
        <div>
          <Label className="text-[10px] uppercase font-semibold text-muted-foreground">To date</Label>
          <DatePicker
            value={endDate}
            onChange={(d) => {
              setEndDate(d);
              setErr(null);
            }}
            className="w-full mt-1"
          />
        </div>
        <div>
          <Label className="text-[10px] uppercase font-semibold text-muted-foreground">To time (IST)</Label>
          <Input
            type="time"
            value={endTime}
            onChange={(e) => {
              setEndTime(e.target.value);
              setErr(null);
            }}
            className="h-8 text-xs mt-1"
          />
        </div>
      </div>

      {/* Quick duration presets */}
      <div className="flex flex-wrap items-center gap-1 pt-0.5">
        <span className="text-[10px] text-muted-foreground font-medium mr-1">Presets:</span>
        {[
          { label: "15m", min: 15 },
          { label: "30m", min: 30 },
          { label: "45m", min: 45 },
          { label: "1h", min: 60 },
          { label: "2h", min: 120 },
          { label: "3h", min: 180 },
        ].map((p) => (
          <Button
            key={p.min}
            type="button"
            variant="outline"
            size="sm"
            className="h-6 px-1.5 text-[10px] bg-background"
            onClick={() => applyPreset(p.min)}
          >
            {p.label}
          </Button>
        ))}
      </div>

      {err && <p className="text-xs text-red-600 font-medium">{err}</p>}

      <div className="flex items-center gap-2 pt-1">
        <Button type="button" size="sm" className="h-8 text-xs gap-1" onClick={handleAdd}>
          <Check className="h-3.5 w-3.5" />
          <span>{submitLabel}</span>
        </Button>
        <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** One row of the "Selected ranges" list — shows the range, and an inline From/To editor. */
function RangeRow({
  range,
  dur,
  long,
  cap,
  effMaxLabel,
  forOther,
  onRemove,
  onSave,
  onLocate,
}: {
  range: RangeSelection;
  dur: number;
  long: boolean;
  cap: boolean;
  effMaxLabel: string;
  forOther: boolean;
  onRemove: () => void;
  onSave: (next: RangeSelection) => string | null;
  onLocate: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [startDate, setStartDate] = useState(range.startDate);
  const [startTime, setStartTime] = useState(fmtMin(range.startMin));
  const [endDate, setEndDate] = useState(range.endDate);
  const [endTime, setEndTime] = useState(fmtMin(range.endMin));
  const [err, setErr] = useState<string | null>(null);

  // Keep local fields in sync if the parent replaces the range (e.g. merge).
  useEffect(() => {
    setStartDate(range.startDate);
    setStartTime(fmtMin(range.startMin));
    setEndDate(range.endDate);
    setEndTime(fmtMin(range.endMin));
  }, [range]);

  const calcEditDur = useMemo(() => {
    const sT = parseTime(startTime);
    const eT = parseTime(endTime);
    if (sT === null || eT === null) return 0;
    const sAbs = slotIndex(startDate, sT);
    let eAbs = slotIndex(endDate, eT);
    if (eT === 0 && endDate === addDays(startDate, 1)) {
      eAbs = slotIndex(startDate, 1440);
    }
    return Math.max(0, eAbs - sAbs);
  }, [startDate, startTime, endDate, endTime]);

  function applyPreset(minutes: number) {
    const sT = parseTime(startTime);
    if (sT === null) return;
    const endAbs = slotIndex(startDate, sT) + minutes;
    const newEndDt = new Date(endAbs * 60000).toISOString().slice(0, 10);
    const newEMin = endAbs % 1440;
    setEndDate(newEndDt);
    setEndTime(fmtMin(newEMin));
    setErr(null);
  }

  function save() {
    const sT = parseTime(startTime);
    const eT = parseTime(endTime);
    if (sT == null || eT == null) {
      setErr("Enter valid times in HH:MM format.");
      return;
    }
    const msg = onSave({ startDate, startMin: sT, endDate, endMin: eT });
    if (msg) {
      setErr(msg);
      return;
    }
    setErr(null);
    setEditing(false);
  }

  return (
    <div
      className={`rounded-md border px-3 py-2 ${
        cap ? "border-red-300 bg-red-50" : "border-border bg-muted/30"
      }`}
    >
      {editing ? (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">Edit Slot</span>
            <span className="text-xs font-semibold px-2 py-0.5 rounded bg-primary text-white">
              Duration: {calcEditDur > 0 ? fmtDuration(calcEditDur) : "—"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div>
              <Label className="text-[10px] uppercase font-semibold text-muted-foreground">From date</Label>
              <DatePicker
                value={startDate}
                onChange={(d) => {
                  setStartDate(d);
                  if (endDate < d) setEndDate(d);
                  setErr(null);
                }}
                className="w-full mt-1"
              />
            </div>
            <div>
              <Label className="text-[10px] uppercase font-semibold text-muted-foreground">From time (IST)</Label>
              <Input
                type="time"
                value={startTime}
                onChange={(e) => {
                  setStartTime(e.target.value);
                  setErr(null);
                }}
                className="h-8 text-xs mt-1"
              />
            </div>
            <div>
              <Label className="text-[10px] uppercase font-semibold text-muted-foreground">To date</Label>
              <DatePicker
                value={endDate}
                onChange={(d) => {
                  setEndDate(d);
                  setErr(null);
                }}
                className="w-full mt-1"
              />
            </div>
            <div>
              <Label className="text-[10px] uppercase font-semibold text-muted-foreground">To time (IST)</Label>
              <Input
                type="time"
                value={endTime}
                onChange={(e) => {
                  setEndTime(e.target.value);
                  setErr(null);
                }}
                className="h-8 text-xs mt-1"
              />
            </div>
          </div>

          {/* Quick presets */}
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            <span className="text-[10px] text-muted-foreground font-medium mr-1">Presets:</span>
            {[
              { label: "15m", min: 15 },
              { label: "30m", min: 30 },
              { label: "45m", min: 45 },
              { label: "1h", min: 60 },
              { label: "2h", min: 120 },
              { label: "3h", min: 180 },
            ].map((p) => (
              <Button
                key={p.min}
                type="button"
                variant="outline"
                size="sm"
                className="h-6 px-1.5 text-[10px] bg-background"
                onClick={() => applyPreset(p.min)}
              >
                {p.label}
              </Button>
            ))}
          </div>

          {err && <p className="text-xs text-red-600 font-medium">{err}</p>}
          <div className="flex items-center gap-2 pt-1">
            <Button type="button" size="sm" onClick={save}>
              Save
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => { setErr(null); setEditing(false); }}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={long ? "destructive" : cap ? "outline" : "default"}>
            {fmtSlotRange(range.startDate, range.startMin, range.endDate, range.endMin)}
          </Badge>
          <span className="text-xs text-muted-foreground font-semibold bg-muted px-2 py-0.5 rounded border">
            {fmtDuration(dur)}
          </span>
          <Badge variant="secondary">
            {long ? "Long (POC)" : forOther ? "On-behalf block" : "Self"}
          </Badge>
          {cap && <span className="text-xs text-red-600 font-semibold">over {effMaxLabel} limit</span>}
          <span className="ml-auto flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              title="Show this slot on the calendar"
              onClick={onLocate}
            >
              <Crosshair className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              title="Edit From / To"
              onClick={() => setEditing(true)}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-red-600 hover:text-red-700 hover:bg-red-50"
              onClick={onRemove}
              title="Remove this slot"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </span>
        </div>
      )}
    </div>
  );
}

/** Quick Modal to select a slot by Date range, Start Time, and Duration / End Time */
function QuickAddSlotDialog({
  open,
  onOpenChange,
  initialDate,
  todayKey,
  nowMin,
  bookings,
  pendingRanges,
  onAddSlot,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialDate: string;
  todayKey: string;
  nowMin: number;
  bookings: BookingBlock[];
  /** Slots already picked for this booking — a new slot may not overlap them. */
  pendingRanges: RangeSelection[];
  /** false = the slot was rejected upstream; the dialog stays open with its values. */
  onAddSlot: (range: RangeSelection) => boolean;
}) {
  const [date, setDate] = useState(initialDate);
  const [endDate, setEndDate] = useState(initialDate);
  const [startTime, setStartTime] = useState("10:00");
  const [endTime, setEndTime] = useState("11:00");
  const [err, setErr] = useState<string | null>(null);

  // Helper to compute smart initial start time (avoid past slots on today)
  const getSmartInitialTimes = useCallback((targetDate: string) => {
    let sMin = 10 * 60; // default 10:00 AM
    if (targetDate === todayKey) {
      // Pick next round 30-min interval in future
      const nextMin = Math.ceil((nowMin + 15) / 30) * 30;
      sMin = Math.min(23 * 60, Math.max(8 * 60, nextMin));
    }
    const eMin = Math.min(24 * 60, sMin + 60);
    return {
      start: fmtMin(sMin),
      end: fmtMin(eMin % 1440),
      endDt: eMin >= 1440 ? addDays(targetDate, 1) : targetDate,
    };
  }, [todayKey, nowMin]);

  useEffect(() => {
    if (open) {
      setDate(initialDate);
      const { start, end, endDt } = getSmartInitialTimes(initialDate);
      setStartTime(start);
      setEndTime(end);
      setEndDate(endDt);
      setErr(null);
    }
  }, [open, initialDate, getSmartInitialTimes]);

  // Duration in minutes calculated from current date/time values
  const currentDurationMin = useMemo(() => {
    const sMin = parseTime(startTime);
    const eMin = parseTime(endTime);
    if (sMin === null || eMin === null) return 0;
    const startAbs = slotIndex(date, sMin);
    const endAbs = slotIndex(endDate, eMin === 0 && endDate > date ? 1440 : eMin);
    return Math.max(0, endAbs - startAbs);
  }, [date, endDate, startTime, endTime]);

  // When user changes date, adjust end date if needed
  const handleStartDateChange = (newDate: string) => {
    setDate(newDate);
    if (endDate < newDate) {
      setEndDate(newDate);
    }
    setErr(null);
  };

  // Handle duration preset clicks (15m, 30m, 1h, 2h, etc.)
  const applyPresetDuration = (min: number) => {
    const sMin = parseTime(startTime);
    if (sMin === null) return;
    const endAbs = slotIndex(date, sMin) + min;
    const newEndDt = new Date(endAbs * 60000).toISOString().slice(0, 10);
    const newEMin = endAbs % 1440;
    setEndDate(newEndDt);
    setEndTime(fmtMin(newEMin));
    setErr(null);
  };

  // When user changes Start Time, automatically update End Time by preserving duration
  const handleStartTimeChange = (newStartTime: string) => {
    setStartTime(newStartTime);
    setErr(null);
    const sMin = parseTime(newStartTime);
    if (sMin !== null) {
      const dur = currentDurationMin > 0 ? currentDurationMin : 60;
      const endAbs = slotIndex(date, sMin) + dur;
      const newEndDt = new Date(endAbs * 60000).toISOString().slice(0, 10);
      const newEMin = endAbs % 1440;
      setEndDate(newEndDt);
      setEndTime(fmtMin(newEMin));
    }
  };

  function handleAdd() {
    const sMin = parseTime(startTime);
    if (sMin === null) {
      setErr("Please enter a valid start time (HH:MM).");
      return;
    }
    const eMin = parseTime(endTime);
    if (eMin === null) {
      setErr("Please enter a valid end time (HH:MM).");
      return;
    }
    if (endDate < date) {
      setErr("End date cannot be before the start date.");
      return;
    }
    const startAbs = slotIndex(date, sMin);
    let endAbs = slotIndex(endDate, eMin);
    // If end time is 00:00 on the day after start date, that represents 24:00 (midnight of start date)
    if (eMin === 0 && endDate === addDays(date, 1)) {
      endAbs = slotIndex(date, 1440);
    }
    if (endAbs <= startAbs) {
      setErr("End time must be after the start time.");
      return;
    }
    if (startAbs <= slotIndex(todayKey, nowMin)) {
      setErr("Selected start time must be in the future.");
      return;
    }
    const range: RangeSelection = {
      startDate: date,
      startMin: sMin,
      endDate: endDate,
      endMin: eMin === 0 && endDate === addDays(date, 1) ? 1440 : eMin,
    };
    // Conflict checks: already-booked slots on the server…
    const [s, e] = absMin(range);
    const overlapsBooked = bookings.some((b) => {
      return s < slotIndex(b.endDate, b.endMin) && e > slotIndex(b.startDate, b.startMin);
    });
    if (overlapsBooked) {
      setErr("That time slot overlaps an already-booked slot.");
      return;
    }
    // …and slots already picked for this same booking.
    if (pendingRanges.some((p) => rangesOverlapStrict(p, range))) {
      setErr("That time slot overlaps one you already selected for this booking.");
      return;
    }
    setErr(null);
    if (!onAddSlot(range)) return;
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-primary" />
            Quick Add Slot
          </DialogTitle>
          <DialogDescription>
            Select a date, start time, and end time or duration, then press Save Slot.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs font-semibold">From date</Label>
              <div className="mt-1">
                <DatePicker
                  value={date}
                  onChange={handleStartDateChange}
                  className="w-full"
                />
              </div>
            </div>
            <div>
              <Label className="text-xs font-semibold">To date</Label>
              <div className="mt-1">
                <DatePicker
                  value={endDate}
                  onChange={(d) => {
                    setEndDate(d);
                    setErr(null);
                  }}
                  className="w-full"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs font-semibold">Start Time (IST)</Label>
              <Input
                type="time"
                step="900"
                value={startTime}
                onChange={(e) => handleStartTimeChange(e.target.value)}
                className="mt-1 font-medium"
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">End Time (IST)</Label>
              <Input
                type="time"
                step="900"
                value={endTime}
                onChange={(e) => {
                  setEndTime(e.target.value);
                  setErr(null);
                }}
                className="mt-1 font-medium"
              />
            </div>
          </div>

          <div>
            <Label className="text-xs font-semibold text-muted-foreground mb-1.5 block">
              Quick Duration Presets
            </Label>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
              {[
                { label: "15 min", min: 15 },
                { label: "30 min", min: 30 },
                { label: "45 min", min: 45 },
                { label: "1 hour", min: 60 },
                { label: "2 hours", min: 120 },
                { label: "3 hours", min: 180 },
              ].map((d) => (
                <Button
                  key={d.min}
                  type="button"
                  size="sm"
                  variant={currentDurationMin === d.min ? "default" : "outline"}
                  className="h-8 text-xs px-1"
                  onClick={() => applyPresetDuration(d.min)}
                >
                  {d.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="rounded-lg bg-muted/50 border p-2.5 text-xs flex items-center justify-between">
            <span className="text-muted-foreground">Calculated Duration:</span>
            <span className="font-semibold text-foreground">
              {currentDurationMin > 0 ? fmtDuration(currentDurationMin) : "—"}
            </span>
          </div>

          {err && (
            <div className="rounded-md border border-red-300 bg-red-50 p-2.5 text-xs text-red-700 font-medium flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
              <span>{err}</span>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={handleAdd}>
            Save Slot
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

