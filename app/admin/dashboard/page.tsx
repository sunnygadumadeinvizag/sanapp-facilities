import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { verifyAppSession } from "@/lib/session";
import { isAdminSession } from "@/lib/auth";
import { addDays, istDateKey, mondayOf } from "@/lib/ist";
import { dashboardAccess } from "@/lib/dashboard";
import { AppShell } from "../../components/AppShell";
import { DashboardGrid } from "../../components/DashboardGrid";
import { Card, CardContent } from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default async function FacilitiesDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string }>;
}) {
  const store = await cookies();
  const session = store.get("app4_session")?.value ?? "";
  const me = await verifyAppSession(session);
  if (!me) {
    return <p className="p-6">Session not found.</p>;
  }
  const admin = await isAdminSession();
  const access = await dashboardAccess();

  const today = istDateKey();

  // Weeks run Monday → Sunday. `?week=YYYY-MM-DD` selects which week to
  // show: any date inside a week picks that whole week, and anything absent
  // or malformed falls back to the week containing today.
  const sp = await searchParams;
  const requested =
    typeof sp.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.week) ? sp.week : null;
  const weekStart = mondayOf(requested ?? today);
  const from = weekStart;
  const to = addDays(weekStart, 6);

  if (!access.visible) {
    return (
      <AppShell me={me} active="admin-dashboard">
        <h1 className="text-xl font-semibold">Bookings Dashboard</h1>
        <Card className="p-6">
          <h2 className="text-lg font-semibold">You have not been added to this dashboard</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            The bookings dashboard is limited to the facilities you have been given access to. Ask
            the app administrator to add your username as a dashboard viewer of the facilities you
            need — or to make you an approval person / POC of them. Being an approval person or a POC
            of a facility already gives you its dashboard, and the right to download its booking
            history.
          </p>
        </Card>
      </AppShell>
    );
  }

  const facilities = access.facilityIds.length > 0
    ? await prisma.facility.findMany({
        where: { id: { in: access.facilityIds } },
        select: {
          id: true,
          name: true,
          isLab: true,
          hasAvSupport: true,
          avSupportRequired: true,
          requiresApproval: true,
          building: { select: { id: true, name: true } },
        },
        orderBy: [{ building: { name: "asc" } }, { name: "asc" }],
      })
    : [];

  // All booking statuses overlapping the displayed week so the viewer can
  // inspect Confirmed, Awaiting approval, Declined, or Cancelled slots.
  const bookings =
    facilities.length > 0
      ? await prisma.booking.findMany({
          where: {
            facilityId: { in: facilities.map((f) => f.id) },
            status: { in: ["CONFIRMED", "PENDING_APPROVAL", "REJECTED", "CANCELLED"] },
          },
          select: {
            id: true,
            code: true,
            batchId: true,
            facilityId: true,
            status: true,
            type: true,
            date: true,
            endDate: true,
            startMin: true,
            endMin: true,
            purpose: true,
            needAvSupport: true,
            supervisorName: true,
            supervisorUsername: true,
            department: true,
            rollNumber: true,
            natureOfAdmission: true,
            specialization: true,
            decisionNote: true,
            facility: { select: { isLab: true, hasAvSupport: true } },
            user: { select: { name: true, username: true } },
            forUser: { select: { name: true, username: true } },
            forUserScope: true,
            forExternalName: true,
            decidedBy: { select: { name: true, username: true } },
          },
          orderBy: [{ date: "asc" }, { startMin: "asc" }],
        })
      : [];

  // A booking's reference lives on the first slot of its submission group;
  // the other slots of the same booking carry no code of their own. Resolve
  // it per batch so every day of a multi-day booking shows the same readable
  // reference instead of falling back to a raw UUID.
  const batchIds = [
    ...new Set(bookings.map((b) => b.batchId).filter((v): v is string => Boolean(v))),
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

  const fromIdx = Date.parse(`${from}T00:00:00Z`) / 60000;
  const toIdx = Date.parse(`${to}T00:00:00Z`) / 60000 + 1440;
  const dayIdx = (d: string) => Date.parse(`${d}T00:00:00Z`) / 60000;
  const endDay = (b: { date: string; endDate: string }) => (b.endDate && b.endDate >= b.date ? b.endDate : b.date);

  const slots = bookings
    .filter((b) => dayIdx(b.date) + b.startMin < toIdx && dayIdx(endDay(b)) + b.endMin > fromIdx)
    .map((b) => ({
      id: b.id,
      code: b.code ?? (b.batchId ? codeByBatch.get(b.batchId) : undefined) ?? "—",
      facilityId: b.facilityId,
      status: b.status,
      type: b.type,
      date: b.date,
      endDate: endDay(b),
      startMin: b.startMin,
      endMin: b.endMin,
      purpose: b.purpose,
      needAvSupport: b.needAvSupport,
      hasAvSupport: b.facility.hasAvSupport,
      // A lab slot shows who supervises it and for which department, so the
      // people watching the dashboard can see what each lab session is.
      isLab: b.facility.isLab,
      supervisor: b.supervisorName
        ? b.supervisorUsername
          ? `${b.supervisorName} (@${b.supervisorUsername})`
          : b.supervisorName
        : null,
      department: b.department,
      // A scholar's lab session also carries the registry details, so the
      // watchers can tell which scholar the slot belongs to.
      rollNumber: b.rollNumber,
      natureOfAdmission: b.natureOfAdmission,
      specialization: b.specialization,
      bookedByName: b.user ? `${b.user.name} (@${b.user.username})` : "—",
      bookedForName:
        b.forUserScope === "EXTERNAL"
          ? `${b.forExternalName ?? "External user"} (External)`
          : b.forUser
            ? `${b.forUser.name} (@${b.forUser.username}) (Institute)`
            : null,
      forUserScope: b.forUserScope ?? null,
      bookedBy:
        b.forUserScope === "EXTERNAL"
          ? `${b.forExternalName ?? "External user"} (External)`
          : b.forUser
            ? `${b.forUser.name} (@${b.forUser.username})`
            : b.user
              ? `${b.user.name} (@${b.user.username})`
              : "—",
      decidedBy: b.decidedBy ? `${b.decidedBy.name} (@${b.decidedBy.username})` : null,
      decisionNote: b.decisionNote,
    }));

  return (
    <AppShell me={me} active="admin-dashboard">
      <h1 className="text-xl font-semibold">Bookings Dashboard</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Monday {from} → Sunday {to}. Showing the facilities you have Dashboard Viewer, Approver, or
        POC access to{admin ? " (all facilities as App Admin)" : ""}. Filter by facility, status,
        facility type, date range, or keyword, then export the filtered rows or download all
        accessible booking history for Excel.
      </p>
      <DashboardGrid
        today={today}
        from={from}
        to={to}
        facilities={facilities.map((f) => ({
          id: f.id,
          name: f.name,
          buildingName: f.building.name,
          isLab: f.isLab,
          hasAvSupport: f.hasAvSupport,
          avSupportRequired: f.avSupportRequired,
          requiresApproval: f.requiresApproval,
        }))}
        slots={slots}
      />
    </AppShell>
  );
}
