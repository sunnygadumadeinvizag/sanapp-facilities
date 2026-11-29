import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { currentUser, isAdminSession } from "@/lib/auth";
import { facilityAccess } from "@/lib/approval";

/** Download a file attached to a booking comment. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; commentId: string; attId: string }> }
) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id, commentId, attId } = await params;
  const booking = await prisma.booking.findUnique({
    where: { id },
    select: { id: true, batchId: true, facilityId: true, userId: true, forUserId: true },
  });
  if (!booking) return NextResponse.json({ error: "not found" }, { status: 404 });

  const admin = await isAdminSession();
  const access = await facilityAccess(booking.facilityId, user.id, admin ? "ADMIN" : user.role);
  const canView =
    admin || access.manages || booking.userId === user.id || booking.forUserId === user.id;
  if (!canView) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const slotIds = booking.batchId
    ? (
        await prisma.booking.findMany({
          where: { batchId: booking.batchId },
          select: { id: true },
        })
      ).map((r) => r.id)
    : [booking.id];

  const att = await prisma.bookingCommentAttachment.findFirst({
    where: {
      id: attId,
      commentId,
      comment: { bookingId: { in: slotIds } },
    },
  });
  if (!att) return NextResponse.json({ error: "not found" }, { status: 404 });

  return new NextResponse(new Uint8Array(att.data), {
    headers: {
      "content-type": att.mimeType || "application/octet-stream",
      "content-disposition": `attachment; filename="${encodeURIComponent(att.fileName)}"`,
    },
  });
}
