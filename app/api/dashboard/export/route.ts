import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import type { BookingStatus, Prisma } from "@/generated/prisma/client";
import { currentUser } from "@/lib/auth";
import { dashboardAccess } from "@/lib/dashboard";
import { bookingTypeLabel, bookingStatusLabel, primaryRoleLabel } from "@/lib/labels";
import { fmtDuration, fmtIstDateTime, fmtMin, slotDurationMin } from "@/lib/ist";

/**
 * GET /api/dashboard/export?facilityId=a,b&from=YYYY-MM-DD&to=YYYY-MM-DD&status=...&facilityType=...&q=...&all=1
 *
 * Exports booking history for the accessible facilities as an Excel-ready
 * UTF-8 BOM CSV with CRLF line endings. Supports either:
 *   - `all=1`: every booking across all accessible facilities, all dates & statuses
 *   - filtered export: facilityId(s), overlapping date window [from, to],
 *     booking status(es), facilityType (LAB | AV | STANDARD), and keyword `q`.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_STATUSES = new Set<BookingStatus>([
  "CONFIRMED",
  "PENDING_APPROVAL",
  "REJECTED",
  "CANCELLED",
]);

/** RFC-4180 style CSV field: always quoted, inner quotes doubled. */
function csvField(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function csvRow(fields: unknown[]): string {
  return fields.map(csvField).join(",");
}

function fileName(opts: { all: boolean; from: string; to: string; status: string }): string {
  const today = new Date().toISOString().slice(0, 10);
  if (opts.all) return `facilities-bookings-all-${today}.csv`;
  const range = opts.from || opts.to ? `-${opts.from || "start"}_${opts.to || today}` : "";
  const st = opts.status && opts.status !== "ALL" ? `-${opts.status.toLowerCase()}` : "";
  return `facilities-bookings${range}${st}-${today}.csv`;
}

function facilityTypeDisplay(f: { isLab: boolean; hasAvSupport: boolean }): string {
  if (f.isLab && f.hasAvSupport) return "LAB + AV";
  if (f.isLab) return "LAB";
  if (f.hasAvSupport) return "AV";
  return "Standard";
}

export async function GET(request: NextRequest) {
  const me = await currentUser();
  if (!me) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const access = await dashboardAccess();
  if (!access.visible) {
    return NextResponse.json(
      { error: "You have not been given access to the bookings dashboard" },
      { status: 403 }
    );
  }

  const params = request.nextUrl.searchParams;
  const exportAll = params.get("all") === "1";

  const requested = exportAll
    ? []
    : (params.get("facilityId") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
  const allowed = new Set(access.facilityIds);
  const isAdmin = me.role === "ADMIN";

  let facilityIds: string[];
  if (requested.length === 0) {
    facilityIds = access.facilityIds;
  } else if (isAdmin) {
    facilityIds = requested;
  } else {
    const outside = requested.filter((id) => !allowed.has(id));
    if (outside.length > 0) {
      return NextResponse.json(
        { error: "You do not have access to the booking history of those facilities" },
        { status: 403 }
      );
    }
    facilityIds = requested;
  }

  if (facilityIds.length === 0) {
    return NextResponse.json(
      { error: "No facilities are available to export for your account" },
      { status: 400 }
    );
  }

  const from = exportAll ? "" : (params.get("from") ?? "").trim();
  const to = exportAll ? "" : (params.get("to") ?? "").trim();
  const rawStatus = exportAll ? "ALL" : (params.get("status") ?? "ALL").trim().toUpperCase();
  const facilityType = exportAll ? "ALL" : (params.get("facilityType") ?? "ALL").trim().toUpperCase();
  const q = exportAll ? "" : (params.get("q") ?? "").trim();

  const andClauses: Prisma.BookingWhereInput[] = [{ facilityId: { in: facilityIds } }];

  // Overlapping date window [from, to] (handles multi-day bookings via endDate).
  if (DATE_RE.test(to)) {
    andClauses.push({ date: { lte: to } });
  }
  if (DATE_RE.test(from)) {
    andClauses.push({
      OR: [
        { endDate: { gte: from } },
        { endDate: "", date: { gte: from } },
      ],
    });
  }

  if (rawStatus && rawStatus !== "ALL") {
    const statuses = rawStatus
      .split(",")
      .map((s) => s.trim())
      .filter((s): s is BookingStatus => VALID_STATUSES.has(s as BookingStatus));
    if (statuses.length > 0) {
      andClauses.push({ status: { in: statuses } });
    }
  }

  if (facilityType === "LAB") {
    andClauses.push({ facility: { isLab: true } });
  } else if (facilityType === "AV") {
    andClauses.push({ facility: { hasAvSupport: true } });
  } else if (facilityType === "STANDARD") {
    andClauses.push({ facility: { isLab: false, hasAvSupport: false } });
  }

  if (q) {
    andClauses.push({
      OR: [
        { code: { contains: q, mode: "insensitive" } },
        { purpose: { contains: q, mode: "insensitive" } },
        { department: { contains: q, mode: "insensitive" } },
        { supervisorName: { contains: q, mode: "insensitive" } },
        { supervisorUsername: { contains: q, mode: "insensitive" } },
        { rollNumber: { contains: q, mode: "insensitive" } },
        { natureOfAdmission: { contains: q, mode: "insensitive" } },
        { specialization: { contains: q, mode: "insensitive" } },
        { user: { name: { contains: q, mode: "insensitive" } } },
        { user: { username: { contains: q, mode: "insensitive" } } },
        { forUser: { name: { contains: q, mode: "insensitive" } } },
        { forUser: { username: { contains: q, mode: "insensitive" } } },
        { forExternalName: { contains: q, mode: "insensitive" } },
        { facility: { name: { contains: q, mode: "insensitive" } } },
        { facility: { building: { name: { contains: q, mode: "insensitive" } } } },
      ],
    });
  }

  const rows = await prisma.booking.findMany({
    where: { AND: andClauses },
    orderBy: [
      { facility: { name: "asc" } },
      { date: "asc" },
      { startMin: "asc" },
    ],
    select: {
      id: true,
      code: true,
      batchId: true,
      type: true,
      status: true,
      date: true,
      endDate: true,
      startMin: true,
      endMin: true,
      purpose: true,
      pdfName: true,
      needAvSupport: true,
      createdAt: true,
      approvalRequestedAt: true,
      decidedAt: true,
      decisionNote: true,
      decisionFileName: true,
      cancelledAt: true,
      cancelReason: true,
      supervisorName: true,
      supervisorUsername: true,
      department: true,
      rollNumber: true,
      natureOfAdmission: true,
      specialization: true,
      facility: {
        select: {
          name: true,
          isLab: true,
          hasAvSupport: true,
          avSupportRequired: true,
          requiresApproval: true,
          building: { select: { name: true } },
        },
      },
      user: { select: { name: true, username: true, primaryRole: true } },
      forUser: { select: { name: true, username: true, primaryRole: true } },
      forUserScope: true,
      forExternalName: true,
      decidedBy: { select: { name: true, username: true } },
      cancelledBy: { select: { name: true, username: true } },
    },
  });

  // Resolve canonical booking reference from the first slot of each batch.
  const batchIds = [
    ...new Set(rows.map((r) => r.batchId).filter((v): v is string => Boolean(v))),
  ];
  const anchors =
    batchIds.length > 0
      ? await prisma.booking.findMany({
          where: { batchId: { in: batchIds }, code: { not: null } },
          select: { batchId: true, code: true },
          orderBy: { createdAt: "asc" },
        })
      : [];
  const codeByBatch = new Map<string, string>();
  for (const a of anchors) {
    if (a.batchId && a.code && !codeByBatch.has(a.batchId)) codeByBatch.set(a.batchId, a.code);
  }

  const header = [
    "Booking Reference",
    "Slot ID",
    "Status",
    "Booking Type",
    "Building",
    "Facility",
    "Facility Type",
    "Is LAB Facility",
    "Is AV Facility",
    "AV Support Required by Facility",
    "AV Support Requested",
    "Start Date",
    "End Date",
    "Start Time (IST)",
    "End Time (IST)",
    "Duration",
    "Booked By (Name)",
    "Booked By (Username)",
    "Booked By (Role)",
    "Booked For Scope (Institute/External)",
    "Booked For / On Behalf Of (Name)",
    "Booked For (Username)",
    "Booked For (Role)",
    "Scholar Name",
    "Scholar Roll Number",
    "Nature of Admission",
    "Specialization",
    "Supervisor Name",
    "Supervisor Username",
    "Department",
    "Description / Purpose",
    "Attachment (PDF)",
    "Requires Approval",
    "Approval Requested At (IST)",
    "Approved / Decided At (IST)",
    "Approved / Decided By",
    "Approval / Decision Note",
    "Decision Attachment",
    "Cancelled At (IST)",
    "Cancelled By",
    "Cancellation Reason",
    "Created At (IST)",
  ];

  const lines = [csvRow(header)];
  for (const r of rows) {
    const endDay = r.endDate && r.endDate >= r.date ? r.endDate : r.date;
    const effectiveBooker = r.forUser ?? r.user;
    const isScholarRecord = effectiveBooker?.primaryRole === "SCHOLAR" || Boolean(r.rollNumber);
    const scholarName = isScholarRecord ? (effectiveBooker?.name ?? "") : "";

    lines.push(
      csvRow([
        r.code ?? (r.batchId ? codeByBatch.get(r.batchId) : undefined) ?? "",
        r.id,
        bookingStatusLabel(r.status),
        bookingTypeLabel(r.type),
        r.facility.building.name,
        r.facility.name,
        facilityTypeDisplay(r.facility),
        r.facility.isLab ? "Yes" : "No",
        r.facility.hasAvSupport ? "Yes" : "No",
        r.facility.avSupportRequired ? "Yes" : "No",
        r.needAvSupport ? "Yes — AV technician needed" : "No",
        r.date,
        endDay,
        fmtMin(r.startMin),
        fmtMin(r.endMin),
        fmtDuration(slotDurationMin(r.date, r.startMin, endDay, r.endMin)),
        r.user?.name ?? "",
        r.user?.username ?? "",
        r.user?.primaryRole ? primaryRoleLabel(r.user.primaryRole) : "",
        r.forUserScope === "EXTERNAL"
          ? "External"
          : r.forUser
            ? "Institute"
            : "",
        r.forUserScope === "EXTERNAL" ? (r.forExternalName ?? "") : (r.forUser?.name ?? ""),
        r.forUser?.username ?? "",
        r.forUser?.primaryRole ? primaryRoleLabel(r.forUser.primaryRole) : "",
        scholarName,
        r.rollNumber ?? "",
        r.natureOfAdmission ?? "",
        r.specialization ?? "",
        r.supervisorName ?? "",
        r.supervisorUsername ?? "",
        r.department ?? "",
        r.purpose ?? "",
        r.pdfName ?? "",
        r.facility.requiresApproval ? "Yes" : "No",
        fmtIstDateTime(r.approvalRequestedAt?.toISOString() ?? null).replace(/ IST$/, ""),
        fmtIstDateTime(r.decidedAt?.toISOString() ?? null).replace(/ IST$/, ""),
        r.decidedBy ? `${r.decidedBy.name} (@${r.decidedBy.username})` : "",
        r.decisionNote ?? "",
        r.decisionFileName ?? "",
        fmtIstDateTime(r.cancelledAt?.toISOString() ?? null).replace(/ IST$/, ""),
        r.cancelledBy ? `${r.cancelledBy.name} (@${r.cancelledBy.username})` : "",
        r.cancelReason ?? "",
        fmtIstDateTime(r.createdAt.toISOString()).replace(/ IST$/, ""),
      ])
    );
  }

  const csv = `\uFEFF${lines.join("\r\n")}\r\n`;

  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${fileName({
        all: exportAll,
        from,
        to,
        status: rawStatus,
      })}"`,
      "cache-control": "no-store",
    },
  });
}
