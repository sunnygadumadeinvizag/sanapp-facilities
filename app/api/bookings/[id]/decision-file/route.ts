import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { currentUser, isAdminSession } from "@/lib/auth";
import { facilityAccess } from "@/lib/approval";

/**
 * Download the optional file uploaded by the approver when approving/declining.
 * Accessible to the booker, the on-behalf user, facility approvers/POCs, and ADMINs.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const booking = await prisma.booking.findUnique({
    where: { id },
    select: {
      id: true,
      facilityId: true,
      userId: true,
      forUserId: true,
      decisionFile: true,
      decisionFileName: true,
      decisionFileMime: true,
    },
  });
  if (!booking || !booking.decisionFile || !booking.decisionFileName) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const admin = await isAdminSession();
  const access = await facilityAccess(booking.facilityId, user.id, admin ? "ADMIN" : user.role);
  const canView =
    admin ||
    access.manages ||
    booking.userId === user.id ||
    booking.forUserId === user.id;
  if (!canView) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  return new NextResponse(new Uint8Array(booking.decisionFile), {
    headers: {
      "content-type": booking.decisionFileMime || "application/octet-stream",
      "content-disposition": `attachment; filename="${encodeURIComponent(booking.decisionFileName)}"`,
    },
  });
}
