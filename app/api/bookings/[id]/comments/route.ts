import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { currentUser, isAdminSession } from "@/lib/auth";
import { facilityAccess } from "@/lib/approval";

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB per file
const MAX_BODY_CHARS = 2000;

async function resolveBookingContext(id: string, user: { id: string; role: string }) {
  const booking = await prisma.booking.findUnique({
    where: { id },
    select: {
      id: true,
      batchId: true,
      facilityId: true,
      userId: true,
      forUserId: true,
      status: true,
      decidedAt: true,
      decisionNote: true,
      decisionFileName: true,
      decisionFileSize: true,
      decidedBy: { select: { name: true, username: true } },
    },
  });
  if (!booking) return null;

  const admin = await isAdminSession();
  const access = await facilityAccess(booking.facilityId, user.id, admin ? "ADMIN" : user.role);
  const isBooker = booking.userId === user.id || booking.forUserId === user.id;
  const canView = admin || access.manages || isBooker;

  const slotIds = booking.batchId
    ? (
        await prisma.booking.findMany({
          where: { batchId: booking.batchId },
          select: { id: true },
        })
      ).map((r) => r.id)
    : [booking.id];

  return { booking, admin, access, isBooker, canView, slotIds };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const ctx = await resolveBookingContext(id, user);
  if (!ctx) return NextResponse.json({ error: "Booking not found" }, { status: 404 });
  if (!ctx.canView) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const comments = await prisma.bookingComment.findMany({
    where: { bookingId: { in: ctx.slotIds } },
    orderBy: { createdAt: "asc" },
    include: {
      author: { select: { id: true, name: true, username: true } },
      attachments: {
        orderBy: { createdAt: "asc" },
        select: { id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true },
      },
    },
  });

  const b = ctx.booking;
  return NextResponse.json({
    decision: {
      bookingId: b.id,
      status: b.status,
      decidedAt: b.decidedAt ? b.decidedAt.toISOString() : null,
      decidedBy: b.decidedBy ? `${b.decidedBy.name} (@${b.decidedBy.username})` : null,
      decisionNote: b.decisionNote,
      decisionFileName: b.decisionFileName,
      decisionFileSize: b.decisionFileSize,
    },
    comments: comments.map((c) => ({
      id: c.id,
      bookingId: c.bookingId,
      authorRole: c.authorRole,
      body: c.body,
      createdAt: c.createdAt.toISOString(),
      author: c.author,
      attachments: c.attachments.map((a) => ({
        id: a.id,
        fileName: a.fileName,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
      })),
    })),
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const ctx = await resolveBookingContext(id, user);
  if (!ctx) return NextResponse.json({ error: "Booking not found" }, { status: 404 });
  if (!ctx.canView) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  let text = "";
  const files: { data: Uint8Array<ArrayBuffer>; name: string; mime: string; size: number }[] = [];

  const ct = request.headers.get("content-type") ?? "";
  if (ct.includes("multipart/form-data")) {
    const form = await request.formData();
    text = String(form.get("body") ?? "").trim().slice(0, MAX_BODY_CHARS);
    const rawFiles = [...form.getAll("files"), ...form.getAll("file")];
    for (const f of rawFiles) {
      if (typeof f === "string" || f.size === 0) continue;
      if (f.size > MAX_FILE_BYTES) {
        return NextResponse.json(
          { error: `File "${f.name}" exceeds the 5 MB limit` },
          { status: 400 }
        );
      }
      const ab = await f.arrayBuffer();
      const bytes = new Uint8Array(new ArrayBuffer(ab.byteLength));
      bytes.set(new Uint8Array(ab));
      files.push({
        data: bytes,
        name: f.name || "attachment",
        mime: f.type || "application/octet-stream",
        size: bytes.byteLength,
      });
    }
  } else {
    const body = await request.json().catch(() => ({} as Record<string, unknown>));
    text = String(body.body ?? "").trim().slice(0, MAX_BODY_CHARS);
  }

  if (!text && files.length === 0) {
    return NextResponse.json(
      { error: "Enter a comment or attach at least one file" },
      { status: 400 }
    );
  }

  const authorRole = ctx.admin
    ? "ADMIN"
    : ctx.access.manages && !ctx.isBooker
      ? "APPROVER"
      : "BOOKER";

  const created = await prisma.bookingComment.create({
    data: {
      bookingId: ctx.booking.id,
      authorId: user.id,
      authorRole,
      body: text || `Attached ${files.length} file${files.length === 1 ? "" : "s"}`,
      ...(files.length > 0
        ? {
            attachments: {
              create: files.map((f) => ({
                fileName: f.name,
                mimeType: f.mime,
                sizeBytes: f.size,
                data: f.data,
              })),
            },
          }
        : {}),
    },
    include: {
      author: { select: { id: true, name: true, username: true } },
      attachments: {
        orderBy: { createdAt: "asc" },
        select: { id: true, fileName: true, mimeType: true, sizeBytes: true },
      },
    },
  });

  return NextResponse.json(
    {
      comment: {
        id: created.id,
        bookingId: created.bookingId,
        authorRole: created.authorRole,
        body: created.body,
        createdAt: created.createdAt.toISOString(),
        author: created.author,
        attachments: created.attachments,
      },
    },
    { status: 201 }
  );
}
