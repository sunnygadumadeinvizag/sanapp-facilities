import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma, type BookingStatus } from "@/generated/prisma/client";
import { currentUser, listSsoUsers } from "@/lib/auth";
import { isPocOfFacility } from "@/lib/poc";
import { facilityAccess, isApproverOfFacility } from "@/lib/approval";
import {
  PDF_MAX_BYTES,
  SLOT_MAX_MINUTES,
  SLOT_MIN_MINUTES,
  fmtMin,
  istDateKey,
  istMinute,
  slotDurationMin,
  slotIndex,
} from "@/lib/ist";
import { effectiveMaxMinutes } from "@/lib/limits";
import { availabilityError, facilityAvailability } from "@/lib/availability";
import { cleanText, isScholar, labDetailsError, scholarLabDetailsError } from "@/lib/lab";
import { nextBookingCode, recordEvent, sendBookingDigest, type NotifyBooking } from "@/lib/notify";
import { approvalContext } from "@/lib/approval";
import { queueApprovalRequestMail } from "@/lib/approval-mail";
import { evaluateFacilityBookingAccess } from "@/lib/booking-access";

/** Slots that occupy the calendar: confirmed bookings and requests awaiting a decision. */
const OCCUPYING_STATUSES: BookingStatus[] = ["CONFIRMED", "PENDING_APPROVAL"];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/** Effective end day of a booking (multi-day support: "" means same day). */
function endDayOf(date: string, endDate: string): string {
  return endDate && endDate >= date ? endDate : date;
}

/** HH:MM label for audit-trail change entries. */
function fmtMinLabel(m: number): string {
  return `${Math.floor(m / 60).toString().padStart(2, "0")}:${(m % 60).toString().padStart(2, "0")}`;
}

const BOOKING_LIST_SELECT = {
  id: true,
  code: true,
  facilityId: true,
  batchId: true,
  type: true,
  status: true,
  date: true,
  endDate: true,
  startMin: true,
  endMin: true,
  purpose: true,
  isPublicPurpose: true,
  pdfName: true,
  isPublicAttachment: true,
  needAvSupport: true,
  // LAB facilities: who supervises the session and for which department. Shown
  // to the people who may see a booking's details, hidden from everybody else
  // (see formatBookingForViewer).
  supervisorUsername: true,
  supervisorName: true,
  department: true,
  // LAB facilities + SCHOLAR bookers: the scholar details taken from the central
  // registry, treated like the rest of a booking's detail (hidden from others).
  rollNumber: true,
  natureOfAdmission: true,
  specialization: true,
  userId: true,
  forUserId: true,
  facility: {
    select: {
      id: true,
      name: true,
      isLab: true,
      building: { select: { id: true, name: true } },
    },
  },
  user: { select: { id: true, username: true, name: true, primaryRole: true } },
  forUser: { select: { id: true, username: true, name: true, primaryRole: true } },
  cancelledAt: true,
  cancelReason: true,
  cancelledBy: { select: { id: true, username: true, name: true, primaryRole: true } },
  approvalRequestedAt: true,
  decidedAt: true,
  decisionNote: true,
  decisionFileName: true,
  decisionFileSize: true,
  version: true,
  decidedBy: { select: { id: true, username: true, name: true, primaryRole: true } },
  _count: { select: { comments: true } },
};

/**
 * Display code of a booking slot: slots of one submission share the booking
 * code, which physically lives on the first slot of the batch. Cache maps
 * batchId -> code so a list of many slots costs at most one query per batch.
 */
async function displayCodeOf(
  b: { id: string; code: string | null; batchId: string | null },
  cache: Map<string, string | null>
): Promise<string> {
  if (b.code) return b.code;
  const key = b.batchId ?? b.id;
  if (!cache.has(key)) {
    const anchor = b.batchId
      ? await prisma.booking.findFirst({
          where: { batchId: b.batchId, code: { not: null } },
          select: { code: true },
          orderBy: { createdAt: "asc" },
        })
      : null;
    cache.set(key, anchor?.code ?? b.id);
  }
  return cache.get(key) ?? b.id;
}

/**
 * What one viewer may see of a slot on the booking calendar.
 *
 * A slot's own details — what it is for, the description, the attachment, the
 * AV request, who it was blocked for, who confirmed it — are only for the
 * people with a reason to know: the booker, the person it was blocked for, the
 * facility's approval people, its POCs, and app admins.
 *
 * Everybody else who is signed in sees exactly three things: when the slot is,
 * WHO booked it, and whether it is confirmed or still awaiting approval. The
 * calendar is shared by the whole institute, so nothing else leaks from it.
 *
 * The redaction happens here, on the server, so a field the viewer may not see
 * never reaches their browser at all.
 */
async function formatBookingForViewer(
  b: any,
  viewerUser: { id: string; role: string },
  pocFacilityMap?: Map<string, boolean>,
  codeCache?: Map<string, string | null>,
  approverFacilityMap?: Map<string, boolean>
) {
  const isAdmin = viewerUser.role === "ADMIN";
  const isBooker = b.userId === viewerUser.id || b.forUserId === viewerUser.id;
  let isPoc = false;
  let isApprover = false;
  if (!isAdmin && !isBooker && b.facilityId) {
    if (pocFacilityMap?.has(b.facilityId)) {
      isPoc = pocFacilityMap.get(b.facilityId)!;
    } else {
      isPoc = await isPocOfFacility(viewerUser.id, b.facilityId);
      pocFacilityMap?.set(b.facilityId, isPoc);
    }
    if (!isPoc) {
      if (approverFacilityMap?.has(b.facilityId)) {
        isApprover = approverFacilityMap.get(b.facilityId)!;
      } else {
        isApprover = await isApproverOfFacility(viewerUser.id, b.facilityId);
        approverFacilityMap?.set(b.facilityId, isApprover);
      }
    }
  }
  const canViewPrivate = isAdmin || isBooker || isPoc || isApprover;

  const canSeePurpose = Boolean(b.isPublicPurpose) || canViewPrivate;
  const canSeeAttachment = Boolean(b.isPublicAttachment) || canViewPrivate;

  return {
    id: b.id,
    code: codeCache
      ? await displayCodeOf(b, codeCache)
      : (b.code ?? b.batchId ?? b.id),
    batchId: b.batchId,
    type: b.type,
    status: b.status,
    date: b.date,
    endDate: endDayOf(b.date, b.endDate),
    startMin: b.startMin,
    endMin: b.endMin,
    facility: b.facility,
    // Who booked the slot — the one person everybody may see. Without access
    // to the details only the name, the username and the id travel.
    user: canViewPrivate
      ? b.user
      : b.user
        ? { id: b.user.id, name: b.user.name, username: b.user.username }
        : null,
    forUser: canViewPrivate ? b.forUser : null,
    purpose: canSeePurpose ? b.purpose : null,
    isPublicPurpose: Boolean(b.isPublicPurpose),
    pdf: canSeeAttachment ? Boolean(b.pdfName) : false,
    pdfName: canSeeAttachment ? b.pdfName : null,
    isPublicAttachment: Boolean(b.isPublicAttachment),
    needAvSupport: canViewPrivate ? Boolean(b.needAvSupport) : false,
    // The lab's supervisor and department are part of a booking's detail: they
    // travel to the booker, the facility's approval people, its POCs and app
    // admins — and to nobody else.
    supervisorUsername: canViewPrivate ? (b.supervisorUsername ?? null) : null,
    supervisorName: canViewPrivate ? (b.supervisorName ?? null) : null,
    department: canViewPrivate ? (b.department ?? null) : null,
    rollNumber: canViewPrivate ? (b.rollNumber ?? null) : null,
    natureOfAdmission: canViewPrivate ? (b.natureOfAdmission ?? null) : null,
    specialization: canViewPrivate ? (b.specialization ?? null) : null,
    /** True for a facility marked "LAB facility" (public: it is a label only). */
    isLab: Boolean(b.facility.isLab),
    /** True when the viewer is seeing a redacted slot (time + booker + state). */
    redacted: !canViewPrivate,
    cancelledAt: canViewPrivate ? b.cancelledAt : null,
    cancelReason: canViewPrivate ? b.cancelReason : null,
    cancelledBy: canViewPrivate ? b.cancelledBy : null,
    // Approval workflow: when the slot started waiting, who decided it and
    // what they said. Null for facilities that never needed an approval.
    approvalRequestedAt: canViewPrivate ? (b.approvalRequestedAt ?? null) : null,
    decidedAt: canViewPrivate ? (b.decidedAt ?? null) : null,
    decidedBy:
      canViewPrivate && b.decidedBy
        ? `${b.decidedBy.name} (@${b.decidedBy.username})`
        : null,
    decisionNote: canViewPrivate ? (b.decisionNote ?? null) : null,
    decisionFileName: canViewPrivate ? (b.decisionFileName ?? null) : null,
    decisionFileSize: canViewPrivate ? (b.decisionFileSize ?? null) : null,
    version: b.version,
    commentCount: canViewPrivate ? (b._count?.comments ?? 0) : 0,
  };
}

/** Raised inside a booking transaction when the slot conflicts — maps to HTTP 409. */
class SlotConflict extends Error {}
class BookingLocked extends Error {}
class VersionConflict extends Error {}

/** True when PostgreSQL rejected the write via the no-overlap exclusion constraint. */
function isExclusionViolation(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const code = (e as { code?: unknown }).code;
  const message = String((e as { message?: unknown }).message ?? "");
  return code === "P2004" || code === "23P01" || /exclusion|no_overlap/i.test(message);
}

async function hasConflict(
  client: { booking: typeof prisma.booking },
  facilityId: string,
  startDate: string,
  endDate: string,
  startMin: number,
  endMin: number,
  excludeId?: string
) {
  const startIdx = slotIndex(startDate, startMin);
  const endIdx = slotIndex(endDate, endMin);
  const overlapping = await client.booking.findMany({
    where: {
      facilityId,
      // A request awaiting approval holds its slot exactly like a confirmed
      // booking, so it counts as a conflict too.
      status: { in: OCCUPYING_STATUSES },
      NOT: excludeId ? { id: excludeId } : undefined,
    },
    select: { id: true, date: true, endDate: true, startMin: true, endMin: true },
  });
  for (const b of overlapping) {
    const bEnd = endDayOf(b.date, b.endDate);
    const bStartIdx = slotIndex(b.date, b.startMin);
    const bEndIdx = slotIndex(bEnd, b.endMin);
    if (startIdx < bEndIdx && endIdx > bStartIdx) return true;
  }
  return false;
}

/** Who holds the confirmed booking overlapping this range (for the 409 payload). */
async function conflictDetails(
  facilityId: string,
  startDate: string,
  endDate: string,
  startMin: number,
  endMin: number
) {
  const startIdx = slotIndex(startDate, startMin);
  const endIdx = slotIndex(endDate, endMin);
  const rows = await prisma.booking.findMany({
    where: { facilityId, status: { in: OCCUPYING_STATUSES } },
    select: {
      status: true,
      date: true,
      endDate: true,
      startMin: true,
      endMin: true,
      user: { select: { name: true, username: true, primaryRole: true } },
      forUser: { select: { name: true, username: true, primaryRole: true } },
    },
  });
  for (const b of rows) {
    const bEnd = endDayOf(b.date, b.endDate);
    if (startIdx < slotIndex(bEnd, b.endMin) && endIdx > slotIndex(b.date, b.startMin)) {
      const pending = b.status === "PENDING_APPROVAL";
      return {
        // Who holds the slot — the one thing every signed-in user may see. A
        // request still waiting for a decision names the person who asked for
        // it as well (the message says it is not confirmed yet).
        booker: b.forUser?.name
          ? `${b.forUser.name} (@${b.forUser.username})`
          : b.user?.name
            ? `${b.user.name} (@${b.user.username})`
            : null,
        pending,
        date: b.date,
        endDate: bEnd,
        startMin: b.startMin,
        endMin: b.endMin,
      };
    }
  }
  return null;
}

export async function GET(request: NextRequest) {
  const user = await currentUser();
  if (!user) return bad("unauthorized", 401);

  const { searchParams } = new URL(request.url);
  const facilityId = searchParams.get("facilityId");
  const date = searchParams.get("date");
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const mine = searchParams.get("mine") === "1";
  const all = searchParams.get("all") === "1";

  // List-view filters (mine/all): q = free-text search, status, booker userId,
  // buildingId, facilityId, and from/to as a start-date range.
  const q = (searchParams.get("q") ?? "").trim().toLowerCase();
  const status = searchParams.get("status") ?? "";
  const userId = searchParams.get("userId") ?? "";
  const buildingId = searchParams.get("buildingId") ?? "";
  const facilityFilter = searchParams.get("facilityId") ?? "";
  const dateFrom = searchParams.get("dateFrom") ?? "";
  const dateTo = searchParams.get("dateTo") ?? "";

  const listWhere: Record<string, unknown> = {};
  if (
    status === "CONFIRMED" ||
    status === "CANCELLED" ||
    status === "PENDING_APPROVAL" ||
    status === "REJECTED"
  ) {
    listWhere.status = status;
  }
  if (userId) {
    // The admin user filter searches the SSO registry, so accept the local
    // id, the SSO id or the username and resolve to the local user.
    const local = await prisma.appUser.findFirst({
      where: { OR: [{ id: userId }, { ssoUserId: userId }, { username: userId }] },
      select: { id: true },
    });
    listWhere.userId = local?.id ?? "__no_user__";
  }
  if (facilityFilter) listWhere.facilityId = facilityFilter;
  if (buildingId) listWhere.facility = { buildingId };
  if (dateFrom && DATE_RE.test(dateFrom)) listWhere.date = { gte: dateFrom, ...(listWhere.date ?? {}) };
  if (dateTo && DATE_RE.test(dateTo)) {
    listWhere.date = { ...(listWhere.date ?? {}), lte: dateTo };
  }
  if (q) {
    const term = { contains: q, mode: "insensitive" as const };
    listWhere.OR = [
      { facility: { name: term } },
      { facility: { building: { name: term } } },
      { purpose: term },
      { user: { name: term } },
      { user: { username: term } },
      { forUser: { name: term } },
      { forUser: { username: term } },
    ];
  }

  const pocMap = new Map<string, boolean>();
  const approverMap = new Map<string, boolean>();
  const codeCache = new Map<string, string | null>();

  if (all) {
    if (user.role !== "ADMIN") return bad("forbidden", 403);
    const rows = await prisma.booking.findMany({
      where: listWhere,
      orderBy: [{ date: "desc" }, { startMin: "desc" }],
      select: BOOKING_LIST_SELECT,
    });
    const bookings = await Promise.all(rows.map((r) => formatBookingForViewer(r, user, pocMap, codeCache, approverMap)));
    return NextResponse.json({ bookings });
  }

  if (mine) {
    const rows = await prisma.booking.findMany({
      // listWhere (filters incl. free-text OR) AND the mine filter.
      where: { AND: [listWhere, { OR: [{ userId: user.id }, { forUserId: user.id }] }] },
      orderBy: [{ date: "asc" }, { startMin: "asc" }],
      select: BOOKING_LIST_SELECT,
    });
    const bookings = await Promise.all(rows.map((r) => formatBookingForViewer(r, user, pocMap, codeCache, approverMap)));
    return NextResponse.json({ bookings });
  }

  if (!facilityId) return bad("facilityId is required");

  // Calendar range query: bookings overlapping [from, to] (both inclusive).
  if (from && to && DATE_RE.test(from) && DATE_RE.test(to)) {
    const rows = await prisma.booking.findMany({
      // Requests awaiting a decision are shown on the calendar as well (in
      // their own colour) — they hold the slot, so hiding them would invite
      // exactly the clash the hold exists to prevent.
      where: { facilityId, status: { in: OCCUPYING_STATUSES } },
      orderBy: [{ date: "asc" }, { startMin: "asc" }],
      select: BOOKING_LIST_SELECT,
    });
    const fromIdx = slotIndex(from, 0);
    const toIdx = slotIndex(to, 1440);
    const filtered = rows.filter((b) => {
      const bEnd = endDayOf(b.date, b.endDate);
      return slotIndex(b.date, b.startMin) < toIdx && slotIndex(bEnd, b.endMin) > fromIdx;
    });
    const bookings = await Promise.all(filtered.map((r) => formatBookingForViewer(r, user, pocMap, undefined, approverMap)));
    return NextResponse.json({ bookings });
  }

  // Single-day query (kept for compatibility): exact day.
  if (!date || !DATE_RE.test(date)) return bad("date (YYYY-MM-DD), from/to, or mine is required");
  const rows = await prisma.booking.findMany({
    where: { facilityId, date, status: { in: OCCUPYING_STATUSES } },
    orderBy: { startMin: "asc" },
    select: BOOKING_LIST_SELECT,
  });
  const bookings = await Promise.all(rows.map((r) => formatBookingForViewer(r, user, pocMap, undefined, approverMap)));
  return NextResponse.json({ bookings });
}

export async function POST(request: NextRequest) {
  const user = await currentUser();
  if (!user) return bad("unauthorized", 401);

  // Accept both plain JSON and multipart/form-data (the latter carries the
  // optional PDF attachment). Both forms carry the same fields.
  const ct = request.headers.get("content-type") ?? "";
  let body: Record<string, unknown> = {};
  let pdf: Buffer | null = null;
  let pdfName: string | null = null;

  if (ct.includes("multipart/form-data")) {
    const form = await request.formData();
    for (const key of [
      "facilityId",
      "date",
      "endDate",
      "startDate",
      "startMin",
      "endMin",
      "purpose",
      "isPublicPurpose",
      "isPublicAttachment",
      "needAvSupport",
      "forUserId",
      "batchId",
      "supervisorUsername",
      "supervisorName",
      "department",
      "rollNumber",
      "natureOfAdmission",
      "specialization",
      "expectedVersion",
    ]) {
      const v = form.get(key);
      if (v !== null && v !== undefined && typeof v === "string") body[key] = v;
    }
    const file = form.get("pdf");
    if (file && typeof file !== "string" && file.size > 0) {
      const bytes = Buffer.from(await file.arrayBuffer());
      const name = file.name || "";
      const type = file.type || "";
      if (bytes.length > PDF_MAX_BYTES) {
        return bad("PDF attachment must be 1 MB or smaller");
      }
      if (!name.toLowerCase().endsWith(".pdf") && type !== "application/pdf") {
        return bad("Attachment must be a PDF file");
      }
      pdf = bytes;
      pdfName = name;
    }
  } else {
    body = await request.json().catch(() => ({}));
  }

  const facilityId = String(body.facilityId ?? "").trim();
  const startDate = String(body.startDate ?? body.date ?? "").trim();
  let endDate = String(body.endDate ?? "").trim();
  const startMin = Number(body.startMin);
  const endMin = Number(body.endMin);
  const purpose = String(body.purpose ?? "").trim();
  // Description and attachment are public by default; the booking form only
  // sends these flags when the booker chose to hide one of them.
  const isPublicPurpose = body.isPublicPurpose === undefined
    ? true
    : body.isPublicPurpose === true ||
      body.isPublicPurpose === "true" ||
      body.isPublicPurpose === "1";
  const isPublicAttachment = body.isPublicAttachment === undefined
    ? true
    : body.isPublicAttachment === true ||
      body.isPublicAttachment === "true" ||
      body.isPublicAttachment === "1";
  const needAvSupportRequested =
    body.needAvSupport === true ||
    body.needAvSupport === "true" ||
    body.needAvSupport === "1";
  const forUserId = String(body.forUserId ?? "").trim();
  const rawForUserScope = String(body.forUserScope ?? "").trim().toUpperCase();
  const forExternalName = cleanText(body.forExternalName, 120);
  const isExternalOnBehalf = rawForUserScope === "EXTERNAL" || (!forUserId && Boolean(forExternalName));
  const resolvedScope: "INSTITUTE" | "EXTERNAL" | null = forUserId
    ? "INSTITUTE"
    : isExternalOnBehalf
      ? "EXTERNAL"
      : null;
  const batchId = String(body.batchId ?? "").trim() || undefined;

  if (!facilityId || !startDate || !DATE_RE.test(startDate)) {
    return bad("facilityId and start date (YYYY-MM-DD) are required");
  }
  if (endDate && !DATE_RE.test(endDate)) {
    return bad("end date (YYYY-MM-DD) is invalid");
  }
  if (!endDate) endDate = startDate; // single-day booking
  if (endDate < startDate) {
    return bad("The end date cannot be before the start date");
  }
  if (!Number.isInteger(startMin) || !Number.isInteger(endMin) || startMin < 0 || endMin > 1440) {
    return bad("Invalid slot times");
  }

  const startIdx = slotIndex(startDate, startMin);
  const endIdx = slotIndex(endDate, endMin);
  if (endIdx <= startIdx) {
    return bad("The slot end must be after its start");
  }
  const duration = endIdx - startIdx;
  if (duration < SLOT_MIN_MINUTES) {
    return bad(`Minimum booking duration is ${SLOT_MIN_MINUTES} minutes`);
  }

  const facility = await prisma.facility.findUnique({
    where: { id: facilityId },
    include: { building: true, roleLimits: true },
  });
  if (!facility || !facility.active || !facility.building.active) {
    return bad("This facility is not available for booking");
  }

  // --- Bookable availability -----------------------------------------------
  // The facility's own hours and closed days (set by the app admin or its
  // approval people). The calendar hides these slots too, but the server rules.
  const outsideAvailability = availabilityError(
    facilityAvailability(facility),
    startDate,
    startMin,
    endDate,
    endMin
  );
  if (outsideAvailability) return bad(outsideAvailability);

  // On an AV-required facility EVERY booking needs the AV technician, whether
  // the booker asked for it or not.
  const needAvSupport = facility.avSupportRequired || needAvSupportRequested;

  // A LAB facility may not be booked without naming the supervisor — the faculty
  // member supervising the session — and the department the work belongs to.
  // Both are recorded on every slot of the submission so the dashboard, the
  // approval queue and the CSV export can say who supervised a lab slot.
  const labSupervisorUsername = cleanText(body.supervisorUsername, 120);
  const labSupervisorName = cleanText(body.supervisorName, 200);
  const labDepartment = cleanText(body.department, 200);
  const labError = labDetailsError(facility.isLab, {
    supervisorUsername: labSupervisorUsername,
    supervisorName: labSupervisorName,
    department: labDepartment,
  });
  if (labError) return bad(labError);

  // LAB facilities booked by a SCHOLAR carry the details already held in the
  // central registry. Parsed here; validated once the effective booker (self or
  // the person a slot is blocked for) is known.
  const scholarRollNumber = cleanText(body.rollNumber, 60);
  const scholarNatureOfAdmission = cleanText(body.natureOfAdmission, 120);
  const scholarSpecialization = cleanText(body.specialization, 120);

  // POC = POC of this facility OR of its building (or an app ADMIN).
  const access = await facilityAccess(facilityId, user.id, user.role);
  const pocHere = access.isAdmin || access.isPoc;
  const bookingAccess = evaluateFacilityBookingAccess(facility, {
    username: user.username,
    primaryRole: user.primaryRole ?? null,
    isAdmin: user.role === "ADMIN",
    baseMayBlockForOthers: pocHere || access.isApprover,
  });
  if (bookingAccess.isDeniedBooking) {
    return bad(
      "Your booking access for this facility has been restricted by the app administrator.",
      403
    );
  }
  const mayBlockFor = bookingAccess.mayBlockForOthers;
  let type: "SELF" | "ON_BEHALF" | "LONG" = "SELF";

  // Eligibility — which SSO primary roles may book this facility.
  // ADMINs can book any facility regardless of their own primary role.
  // ON_BEHALF bookings check the FOR-user's eligibility, not the booker's.
  let resolvedForUserId: string | null = null;
  if (isExternalOnBehalf) {
    type = "ON_BEHALF";
    if (!mayBlockFor) {
      return bad(
        bookingAccess.isNoBlockForOthers
          ? "Blocking slots for another user has been disabled for your account on this facility."
          : "Only a POC of this facility / its building, one of its approval people, or an app ADMIN can block a slot for another user",
        403
      );
    }
    if (!forExternalName) {
      return bad("Please enter the external / manual user's name", 400);
    }
  } else if (forUserId) {
    type = "ON_BEHALF";
    if (!mayBlockFor) {
      return bad(
        bookingAccess.isNoBlockForOthers
          ? "Blocking slots for another user has been disabled for your account on this facility."
          : "Only a POC of this facility / its building, one of its approval people, or an app ADMIN can block a slot for another user",
        403
      );
    }
    let forUser = await prisma.appUser.findFirst({
      where: { OR: [{ ssoUserId: forUserId }, { id: forUserId }, { username: forUserId }] },
    });
    if (!forUser) {
      const ssoUsers = await listSsoUsers();
      const ssoUser = ssoUsers.find((u) => u.id === forUserId || u.username === forUserId);
      if (!ssoUser) return bad("The user this slot is being blocked for was not found", 400);
      forUser = await prisma.appUser.upsert({
        where: { username: ssoUser.username },
        update: {
          ssoUserId: ssoUser.id,
          name: ssoUser.name,
          email: ssoUser.email,
          primaryRole: ssoUser.primaryRole || null,
        },
        create: {
          ssoUserId: ssoUser.id,
          username: ssoUser.username,
          name: ssoUser.name,
          email: ssoUser.email,
          primaryRole: ssoUser.primaryRole || null,
          role: "USER",
        },
      });
    }
    resolvedForUserId = forUser.id;
  }

  // Effective primary role: the person the slot is funded/booked for on an
  // ON_BEHALF block, otherwise the booker themselves.
  let effectivePrimaryRole: string | null = user.primaryRole ?? null;
  if (type === "ON_BEHALF" && resolvedForUserId) {
    const forUser = await prisma.appUser.findUnique({
      where: { id: resolvedForUserId },
      select: { primaryRole: true },
    });
    effectivePrimaryRole = forUser?.primaryRole ?? null;
  }
  const scholarError = isExternalOnBehalf
    ? null
    : scholarLabDetailsError(facility.isLab, effectivePrimaryRole, {
        rollNumber: scholarRollNumber,
      });
  if (scholarError) return bad(scholarError);

  if (facility.allowedRoles.length > 0 && user.role !== "ADMIN" && !isExternalOnBehalf) {
    let eligibleRole: string | null = null;
    if (type === "ON_BEHALF" && resolvedForUserId) {
      const forUser = await prisma.appUser.findUnique({ where: { id: resolvedForUserId } });
      if (!forUser) return bad("The user this slot is being blocked for was not found", 400);
      eligibleRole = forUser.primaryRole ?? null;
    } else {
      eligibleRole = user.primaryRole;
    }
    if (!eligibleRole || !facility.allowedRoles.includes(eligibleRole)) {
      return bad(
        "This facility is restricted — your primary role is not in the allowed list. Contact the app administrator.",
        403
      );
    }
  }

  // --- Configurable maximum duration (building / facility / role caps) ---
  // For ON_BEHALF bookings the FOR-user's role limit applies (like eligibility).
  let capRole = user.primaryRole ?? null;
  if (type === "ON_BEHALF" && resolvedForUserId) {
    const forUser = await prisma.appUser.findUnique({ where: { id: resolvedForUserId } });
    capRole = forUser?.primaryRole ?? null;
  }
  const effMax = effectiveMaxMinutes(
    facility,
    facility.roleLimits.map((r) => ({ role: r.role, maxMinutes: r.maxMinutes })),
    capRole,
    facility.building.maxMinutes
  );

  if (effMax !== null && duration > effMax && user.role !== "ADMIN") {
    if (!pocHere) {
      const fmtMax =
        effMax % 60 === 0
          ? `${effMax / 60} hour${effMax === 60 ? "" : "s"}`
          : `${effMax} minutes`;
      return bad(
        `The maximum booking duration for this facility is ${fmtMax}. Please pick a shorter slot — or ask a facility POC to book it for you.`
      );
    }
    if (forUserId) {
      return bad("Long bookings exceeding the standard limit are made on the booker's own name", 400);
    }
    type = "LONG";
  }

  // --- Approval gate (facilities with requiresApproval) --------------------
  // A regular user's (and a POC's) request is created as PENDING_APPROVAL: the
  // slot is held while an approval person of the facility decides, and it is
  // confirmed only when one of them does. App ADMINs and the facility's
  // approval people book directly — they are the deciders themselves — and so
  // does the ON_BEHALF block they make for somebody else.
  const approval = await approvalContext(facilityId, user.id, user.role);
  const needsApproval = approval.needsApproval;

  // The slot must not be in the past (server time is IST).
  const nowIdx = slotIndex(istDateKey(), istMinute());
  if (startIdx <= nowIdx) {
    return bad("You cannot book a slot that has already started (times are Indian Standard Time)");
  }

  if ((type === "ON_BEHALF" || type === "LONG") && !purpose) {
    return bad("A description is required for this type of booking");
  }
  // A LAB booking always needs a description and the session's PDF attachment.
  if (facility.isLab && !purpose) {
    return bad("A description is required for a lab booking");
  }
  if (facility.isLab && !pdf) {
    return bad("A PDF attachment is required for a lab booking");
  }

  const CONFLICT_MSG =
    "That time range is already booked — please pick a free range in the calendar";
  let booking: {
    id: string;
    code: string | null;
    batchId: string | null;
    facilityId: string;
    needAvSupport: boolean;
    purpose: string | null;
    status: string;
    facility: { name: string; building: { name: string } };
    user: { name: string; username: string } | null;
    forUser: { name: string; username: string } | null;
  };
  try {
    // Lock the facility row so concurrent booking attempts for the same
    // facility serialise — the conflict re-check and the insert are atomic,
    // so two users racing for the same (or overlapping) slot cannot both win.
    booking = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Facility" WHERE id = ${facilityId} FOR UPDATE`;
      if (await hasConflict(tx, facilityId, startDate, endDate, startMin, endMin)) {
        throw new SlotConflict(CONFLICT_MSG);
      }
      // Booking code — the human-friendly reference of the whole submission
      // group. It lives on the FIRST slot of the batch only (the unique index
      // on "code" allows exactly one row per code); every other slot of the
      // same booking resolves the code through the shared batchId.
      const isFirstOfBatch = batchId
        ? !(await tx.booking.findFirst({ where: { batchId }, select: { id: true } }))
        : true;
      const code = isFirstOfBatch ? await nextBookingCode(tx) : null;
      const row = await tx.booking.create({
        data: {
          facilityId,
          batchId,
          code,
          userId: user.id,
          forUserId: resolvedForUserId,
          forUserScope: resolvedScope,
          forExternalName: isExternalOnBehalf ? forExternalName : null,
          type,
          status: needsApproval ? "PENDING_APPROVAL" : "CONFIRMED",
          approvalRequestedAt: needsApproval ? new Date() : null,
          date: startDate,
          endDate,
          startMin,
          endMin,
          purpose: purpose || null,
          isPublicPurpose,
          // LAB facilities only: the supervisor and department of the session.
          supervisorUsername: facility.isLab ? labSupervisorUsername : null,
          supervisorName: facility.isLab ? labSupervisorName : null,
          department: facility.isLab ? labDepartment : null,
          // LAB facilities + SCHOLAR bookers (or manual/external on-behalf details).
          rollNumber:
            facility.isLab && (isScholar(effectivePrimaryRole) || isExternalOnBehalf)
              ? scholarRollNumber
              : null,
          natureOfAdmission:
            facility.isLab && (isScholar(effectivePrimaryRole) || isExternalOnBehalf)
              ? scholarNatureOfAdmission
              : null,
          specialization:
            facility.isLab && (isScholar(effectivePrimaryRole) || isExternalOnBehalf)
              ? scholarSpecialization
              : null,
          // Buffer -> Uint8Array<ArrayBuffer> for Prisma Bytes.
          pdf: pdf ? (() => { const b = new Uint8Array(pdf.byteLength); b.set(pdf); return b; })() : undefined,
          pdfName: pdfName ?? undefined,
          isPublicAttachment,
          needAvSupport,
        },
        include: {
          facility: { select: { id: true, name: true, building: { select: { id: true, name: true } } } },
          user: { select: { id: true, username: true, name: true, primaryRole: true } },
          forUser: { select: { id: true, username: true, name: true, primaryRole: true } },
        },
      });
      // Permanent audit trail — every created slot is recorded.
      await recordEvent(tx, {
        bookingId: row.id,
        kind: "CREATED",
        actorId: user.id,
        actorName: user.name,
        actorUsername: user.username,
      });
      return {
        id: row.id,
        code: row.code,
        batchId: row.batchId,
        facilityId: row.facilityId,
        needAvSupport: row.needAvSupport,
        purpose: row.purpose,
        status: row.status,
        facility: { name: row.facility.name, building: { name: row.facility.building.name } },
        user: row.user ? { name: row.user.name, username: row.user.username } : null,
        forUser: row.forUser ? { name: row.forUser.name, username: row.forUser.username } : null,
      };
    });
  } catch (e) {
    if (e instanceof BookingLocked || e instanceof VersionConflict) {
      return NextResponse.json({ error: e.message }, { status: 409 });
    }
    if (e instanceof SlotConflict || isExclusionViolation(e)) {
      const details = await conflictDetails(facilityId, startDate, endDate, startMin, endMin).catch(() => null);
      return NextResponse.json({ error: CONFLICT_MSG, conflict: details }, { status: 409 });
    }
    throw e;
  }

  if (needsApproval) {
    // The request is not a confirmation, so the facility's booking notifiers
    // are NOT mailed yet — they hear about it once it is decided. The approval
    // people are told instead (one mail per request, not per slot).
    queueApprovalRequestMail(booking);
  } else {
    // Notifier digest — one mail per booking (re-sent/updated when more slots
    // join the same booking). Fire-and-forget: booking succeeds either way.
    void sendBookingDigest({ booking });
  }

  return NextResponse.json(
    {
      booking,
      message: needsApproval
        ? "Slot requested — waiting for the approval person to confirm it"
        : "Booking confirmed",
    },
    { status: 201 }
  );
}


/**
 * PATCH - edit a future booking: change the time range and/or description.
 * Allowed for the booker or an app ADMIN. A moved range is re-validated
 * against the current availability, duration limits and conflicts (ignoring
 * this booking itself); the slot a booking already holds stays editable even
 * when the facility's hours or caps were narrowed afterwards.
 */
export async function PATCH(request: NextRequest) {
  const user = await currentUser();
  if (!user) return bad("unauthorized", 401);

  // Accept both plain JSON and multipart/form-data (the latter carries an
  // optional replacement PDF). Both forms carry the same slot fields.
  const ct = request.headers.get("content-type") ?? "";
  let body: Record<string, unknown> = {};
  let pdf: Buffer | null = null;
  let pdfName: string | null = null;
  let pdfClear = false;
  if (ct.includes("multipart/form-data")) {
    const form = await request.formData();
    for (const key of [
      "id",
      "startDate",
      "endDate",
      "startMin",
      "endMin",
      "purpose",
      "isPublicPurpose",
      "isPublicAttachment",
      "needAvSupport",
      "supervisorUsername",
      "supervisorName",
      "department",
      "rollNumber",
      "natureOfAdmission",
      "specialization",
      "expectedVersion",
    ]) {
      const v = form.get(key);
      if (v !== null && v !== undefined && typeof v === "string") body[key] = v;
    }
    pdfClear = form.get("pdfClear") === "1";
    const file = form.get("pdf");
    if (file && typeof file !== "string" && file.size > 0) {
      const bytes = Buffer.from(await file.arrayBuffer());
      const name = file.name || "";
      const type = file.type || "";
      if (bytes.length > PDF_MAX_BYTES) {
        return bad("PDF attachment must be 1 MB or smaller");
      }
      if (!name.toLowerCase().endsWith(".pdf") && type !== "application/pdf") {
        return bad("Attachment must be a PDF file");
      }
      pdf = bytes;
      pdfName = name;
    }
  } else {
    body = await request.json().catch(() => ({}));
    pdfClear = body.pdfClear === "1";
  }

  const id = String(body.id ?? "").trim();
  if (!id) return bad("id is required");
  const rawExpectedVersion = body.expectedVersion;
  const expectedVersion =
    rawExpectedVersion !== undefined && rawExpectedVersion !== "" && Number.isInteger(Number(rawExpectedVersion))
      ? Number(rawExpectedVersion)
      : null;

  const booking = await prisma.booking.findUnique({ where: { id } });
  if (!booking) return bad("Booking not found", 404);
  if (booking.status === "CANCELLED") return bad("A cancelled booking cannot be edited", 409);
  if (booking.status === "REJECTED") {
    return bad("This request was declined — please make a new booking instead", 409);
  }
  if (booking.decidedAt !== null && user.role !== "ADMIN") {
    return bad(
      "This booking has already been decided and can no longer be edited. You can still post comments and file uploads on it.",
      409
    );
  }

  const canEdit = booking.userId === user.id || user.role === "ADMIN";
  if (!canEdit) {
    return bad("Only the booker or an app admin can edit this booking", 403);
  }

  if (slotIndex(booking.date, booking.startMin) <= slotIndex(istDateKey(), istMinute())) {
    return bad("A slot that has already started cannot be edited");
  }

  // New slot range (defaults to the current one).
  const startDate = String(body.startDate ?? booking.date).trim();
  let endDate = String(body.endDate ?? (booking.endDate || booking.date)).trim();
  const startMin = body.startMin === undefined ? booking.startMin : Number(body.startMin);
  const endMin = body.endMin === undefined ? booking.endMin : Number(body.endMin);
  const purpose =
    body.purpose === undefined ? booking.purpose : String(body.purpose ?? "").trim() || null;

  if (!DATE_RE.test(startDate)) return bad("start date (YYYY-MM-DD) is invalid");
  if (!endDate) endDate = startDate;
  if (endDate < startDate) return bad("The end date cannot be before the start date");
  if (!Number.isInteger(startMin) || !Number.isInteger(endMin) || startMin < 0 || endMin > 1440) {
    return bad("Invalid slot times");
  }

  const startIdx = slotIndex(startDate, startMin);
  const endIdx = slotIndex(endDate, endMin);
  if (endIdx <= startIdx) return bad("The slot end must be after its start");
  const duration = endIdx - startIdx;
  if (duration < SLOT_MIN_MINUTES) {
    return bad(`Minimum booking duration is ${SLOT_MIN_MINUTES} minutes`);
  }
  if (startIdx <= slotIndex(istDateKey(), istMinute())) {
    return bad("You cannot move a booking into the past (times are Indian Standard Time)");
  }

  // A booking that already exists keeps the slot it was given. Narrowing a
  // facility's hours or caps later must not freeze that booking: its
  // description, AV flag and attachment stay editable. Only a slot that
  // actually MOVES is held to the availability and limits in force today.
  const rangeChanged =
    booking.date !== startDate ||
    endDayOf(booking.date, booking.endDate) !== endDate ||
    booking.startMin !== startMin ||
    booking.endMin !== endMin;

  const facility = await prisma.facility.findUnique({
    where: { id: booking.facilityId },
    include: { building: true, roleLimits: true },
  });
  if (!facility || !facility.active || !facility.building.active) {
    return bad("This facility is not available for booking");
  }

  // A LAB booking keeps its description and the session's PDF attachment.
  if (facility.isLab) {
    if (!purpose) return bad("A description is required for a lab booking");
    const keepsAttachment = Boolean((pdf && pdfName) || (booking.pdfName && !pdfClear));
    if (!keepsAttachment) return bad("A PDF attachment is required for a lab booking");
  }

  // Duration limits use the FOR-user's role for on-behalf blocks.
  let capRole = user.primaryRole ?? null;
  if (booking.type === "ON_BEHALF" && booking.forUserId) {
    const forUser = await prisma.appUser.findUnique({ where: { id: booking.forUserId } });
    capRole = forUser?.primaryRole ?? null;
  }
  const effMax = effectiveMaxMinutes(
    facility,
    facility.roleLimits.map((r) => ({ role: r.role, maxMinutes: r.maxMinutes })),
    capRole,
    facility.building.maxMinutes
  );
  if (rangeChanged && effMax !== null && duration > effMax && user.role !== "ADMIN") {
    const fmtMax =
      effMax % 60 === 0
        ? `${effMax / 60} hour${effMax === 60 ? "" : "s"}`
        : `${effMax} minutes`;
    return bad(
      `The maximum booking duration for this facility is ${fmtMax}. Please pick a shorter slot — or ask the app administrator to raise the limit.`
    );
  }

  // --- Bookable availability (the facility's hours and closed days) --------
  // Only for a range that is being moved - see rangeChanged above. An existing
  // booking that sits outside today's hours because they were narrowed later
  // can still be edited, exactly as it was promised when it was made.
  if (rangeChanged) {
    const outsideAvailability = availabilityError(
      facilityAvailability(facility),
      startDate,
      startMin,
      endDate,
      endMin
    );
    if (outsideAvailability) return bad(outsideAvailability);
  }

  // A LAB facility keeps its supervisor and department: an edit may change them,
  // and a lab booking that somehow has none may not be left without them.
  const labPatchUsername =
    body.supervisorUsername === undefined ? undefined : cleanText(body.supervisorUsername, 120);
  const labPatchName =
    body.supervisorName === undefined ? undefined : cleanText(body.supervisorName, 200);
  const labPatchDepartment =
    body.department === undefined ? undefined : cleanText(body.department, 200);
  const labPatchError = labDetailsError(facility.isLab, {
    supervisorUsername: labPatchUsername === undefined ? booking.supervisorUsername : labPatchUsername,
    supervisorName: labPatchName === undefined ? booking.supervisorName : labPatchName,
    department: labPatchDepartment === undefined ? booking.department : labPatchDepartment,
  });
  if (labPatchError) return bad(labPatchError);

  // A scholar's lab booking keeps the registry details too.
  const scholarPatchRoll =
    body.rollNumber === undefined ? undefined : cleanText(body.rollNumber, 60);
  const scholarPatchNature =
    body.natureOfAdmission === undefined ? undefined : cleanText(body.natureOfAdmission, 120);
  const scholarPatchSpecialization =
    body.specialization === undefined ? undefined : cleanText(body.specialization, 120);
  let patchPrimaryRole: string | null = user.primaryRole ?? null;
  if (booking.type === "ON_BEHALF" && booking.forUserId) {
    const forUser = await prisma.appUser.findUnique({
      where: { id: booking.forUserId },
      select: { primaryRole: true },
    });
    patchPrimaryRole = forUser?.primaryRole ?? null;
  }
  const scholarPatchError = scholarLabDetailsError(facility.isLab, patchPrimaryRole, {
    rollNumber: scholarPatchRoll ?? booking.rollNumber,
  });
  if (scholarPatchError) return bad(scholarPatchError);

  // Moving or re-timing a slot of an approval facility has to be approved
  // again: the decision covered the time range that was requested, not a new
  // one. Without this, a request could be approved and then quietly moved.
  const approval = await approvalContext(facility.id, user.id, user.role);
  const needsApproval = approval.needsApproval;

  const CONFLICT_MSG = "That time slot is already booked — please pick a free slot";
  let updated: Prisma.BookingGetPayload<{ select: typeof BOOKING_LIST_SELECT }>;
  let avChanged = false;
  try {
    updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Facility" WHERE id = ${facility.id} FOR UPDATE`;
      const fresh = await tx.booking.findUnique({
        where: { id },
        select: { status: true, decidedAt: true, version: true },
      });
      if (!fresh || fresh.status === "CANCELLED" || fresh.status === "REJECTED") {
        throw new BookingLocked("This booking is no longer editable.");
      }
      if (fresh.decidedAt !== null && user.role !== "ADMIN") {
        throw new BookingLocked(
          "An approver just acted on this booking while you were editing it. Edits are now locked — you can still post comments and file uploads on it."
        );
      }
      if (expectedVersion !== null && fresh.version !== expectedVersion) {
        throw new VersionConflict(
          "This booking was updated or decided while you were editing it. Refresh to see the latest state."
        );
      }
      if (await hasConflict(tx, facility.id, startDate, endDate, startMin, endMin, id)) {
        throw new SlotConflict(CONFLICT_MSG);
      }
      // Change diff for the audit trail (before/after pairs).
      const fmtD = (d: string) => d;
      const changes: { field: string; before: string; after: string }[] = [];
      const needAv = body.needAvSupport === undefined
        ? booking.needAvSupport
        : body.needAvSupport === true || body.needAvSupport === "true" || body.needAvSupport === "1";
      avChanged = needAv !== booking.needAvSupport;
      if (booking.date !== startDate || booking.startMin !== startMin || endDayOf(booking.date, booking.endDate) !== endDayOf(startDate, endDate) || booking.endMin !== endMin) {
        changes.push({
          field: "slot",
          before: `${fmtD(booking.date)} ${fmtMinLabel(booking.startMin)}–${fmtMinLabel(booking.endMin)}`,
          after: `${fmtD(startDate)} ${fmtMinLabel(startMin)}–${fmtMinLabel(endMin)}`,
        });
      }
      if ((booking.purpose ?? "") !== (purpose ?? "")) {
        changes.push({ field: "description", before: booking.purpose ?? "", after: purpose ?? "" });
      }
      if (body.needAvSupport !== undefined && avChanged) {
        changes.push({ field: "AV support", before: booking.needAvSupport ? "requested" : "not requested", after: needAv ? "requested" : "not requested" });
      }
      const data: Prisma.BookingUncheckedUpdateInput = {
        date: startDate,
        endDate,
        startMin,
        endMin,
        purpose,
        version: { increment: 1 },
        ...(labPatchUsername !== undefined ? { supervisorUsername: labPatchUsername } : {}),
        ...(labPatchName !== undefined ? { supervisorName: labPatchName } : {}),
        ...(labPatchDepartment !== undefined ? { department: labPatchDepartment } : {}),
        ...(scholarPatchRoll !== undefined ? { rollNumber: scholarPatchRoll } : {}),
        ...(scholarPatchNature !== undefined ? { natureOfAdmission: scholarPatchNature } : {}),
        ...(scholarPatchSpecialization !== undefined
          ? { specialization: scholarPatchSpecialization }
          : {}),
      };
      if (needsApproval && booking.status === "CONFIRMED") {
        // Back to waiting: the slot is held again and the approval people
        // decide on the new time range.
        data.status = "PENDING_APPROVAL";
        data.approvalRequestedAt = new Date();
        data.decidedAt = null;
        data.decidedById = null;
        data.decisionNote = null;
        changes.push({
          field: "approval",
          before: "confirmed",
          after: "approval requested again for the new time range",
        });
      }
      if (body.isPublicPurpose !== undefined) {
        data.isPublicPurpose =
          body.isPublicPurpose === true ||
          body.isPublicPurpose === "true" ||
          body.isPublicPurpose === "1";
      }
      if (body.isPublicAttachment !== undefined) {
        data.isPublicAttachment =
          body.isPublicAttachment === true ||
          body.isPublicAttachment === "true" ||
          body.isPublicAttachment === "1";
      }
      if (body.needAvSupport !== undefined) {
        data.needAvSupport =
          body.needAvSupport === true ||
          body.needAvSupport === "true" ||
          body.needAvSupport === "1";
      }
      // An AV-required facility keeps AV support on every one of its bookings.
      if (facility.avSupportRequired) data.needAvSupport = true;
      if (pdf && pdfName) {
        const b = new Uint8Array(pdf.byteLength);
        b.set(pdf);
        data.pdf = b;
        data.pdfName = pdfName;
      } else if (pdfClear) {
        data.pdf = null;
        data.pdfName = null;
      }
      const saved = await tx.booking.update({
        where: { id },
        data,
        select: BOOKING_LIST_SELECT,
      });
      // Only log when something actually changed.
      if (changes.length > 0) {
        await recordEvent(tx, {
          bookingId: id,
          kind: "EDITED",
          actorId: user.id,
          actorName: user.name,
          actorUsername: user.username,
          changes,
        });
      }
      return saved;
    });
  } catch (e) {
    if (e instanceof BookingLocked || e instanceof VersionConflict) {
      return NextResponse.json({ error: e.message }, { status: 409 });
    }
    if (e instanceof SlotConflict || isExclusionViolation(e)) {
      const details = await conflictDetails(booking.facilityId, startDate, endDate, startMin, endMin).catch(() => null);
      return NextResponse.json({ error: CONFLICT_MSG, conflict: details }, { status: 409 });
    }
    throw e;
  }

  if (updated.status === "PENDING_APPROVAL") {
    // Still (or again) waiting for a decision: the approval people hear about
    // the new time range, and the booking notifiers hear nothing — there is no
    // confirmed booking to tell them about yet.
    queueApprovalRequestMail(updated);
  } else {
    // Notifier digest — AV-support changes notify even when slot-notify is off
    // (if the facility opted into AV notifications), and any other edit refreshes
    // the booking digest for slot notifiers.
    void sendBookingDigest({ booking: updated, avChanged });
  }

  return NextResponse.json({
    booking: { ...updated, pdf: Boolean(updated.pdfName) },
    message:
      updated.status === "PENDING_APPROVAL"
        ? "Booking updated — waiting for the approval person to confirm it"
        : "Booking updated",
  });
}

export async function DELETE(request: NextRequest) {
  const user = await currentUser();
  if (!user) return bad("unauthorized", 401);

  // Reason travels as a query param (DELETE bodies are unreliable). Accept
  // one id, or several comma-separated ids for bulk cancellation.
  const { searchParams } = new URL(request.url);
  const idParam = searchParams.get("id");
  const reason = (searchParams.get("reason") ?? "").trim().slice(0, 500);
  if (!idParam) return bad("id is required");
  if (!reason) return bad("Reason for cancellation is required");
  const ids = idParam.split(",").map((s) => s.trim()).filter(Boolean);

  const rows = await prisma.booking.findMany({
    where: { id: { in: ids } },
    include: {
      facility: { select: { id: true, name: true, building: { select: { id: true, name: true } } } },
      user: { select: { id: true, username: true, name: true, primaryRole: true } },
      forUser: { select: { id: true, username: true, name: true, primaryRole: true } },
    },
  });
  if (rows.length === 0) return bad("No matching bookings found", 404);

  const nowIdx = slotIndex(istDateKey(), istMinute());
  const results = [];
  const skipped = [];
  // The notification is sent ONCE after the loop: its body is rebuilt from the
  // database and already lists every slot, so notifying inside the loop would
  // send one near-identical mail per cancelled slot.
  let lastCancelled: NotifyBooking | null = null;

  for (const booking of rows) {
    // Who may cancel: the booker, the user the slot is blocked FOR (their own
    // blocked slot), or an app ADMIN.
    const canCancel =
      booking.userId === user.id || booking.forUserId === user.id || user.role === "ADMIN";
    if (!canCancel) {
      skipped.push({ id: booking.id, reason: "not authorized" });
      continue;
    }
    if (booking.status === "CANCELLED") {
      skipped.push({ id: booking.id, reason: "already cancelled" });
      continue;
    }
    if (slotIndex(booking.date, booking.startMin) <= nowIdx) {
      skipped.push({ id: booking.id, reason: "already started" });
      continue;
    }
    await prisma.$transaction([
      prisma.booking.update({
        where: { id: booking.id },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancelledById: user.id,
          cancelReason: reason,
        },
      }),
      // Audit trail — the cancellation with its reason.
      prisma.bookingEvent.create({
        data: {
          bookingId: booking.id,
          kind: "CANCELLED",
          actorId: user.id,
          actorName: user.name,
          actorUsername: user.username,
          reason,
        },
      }),
    ]);
    results.push(booking.id);
    lastCancelled = {
      id: booking.id,
      code: booking.code,
      batchId: booking.batchId,
      facilityId: booking.facilityId,
      needAvSupport: booking.needAvSupport,
      purpose: booking.purpose,
      status: "CANCELLED",
      facility: { name: booking.facility.name, building: { name: booking.facility.building.name } },
      user: booking.user ? { name: booking.user.name, username: booking.user.username } : null,
      forUser: booking.forUser ? { name: booking.forUser.name, username: booking.forUser.username } : null,
    };
  }

  // Refresh the notification so every recipient sees the CANCELLED markers.
  if (lastCancelled) void sendBookingDigest({ booking: lastCancelled });

  return NextResponse.json({
    cancelled: results,
    skipped,
    message:
      results.length === 0
        ? "Nothing was cancelled"
        : `${results.length} booking${results.length === 1 ? "" : "s"} cancelled`,
  });
}
