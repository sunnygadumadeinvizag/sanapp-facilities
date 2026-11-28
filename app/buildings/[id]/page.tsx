import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { Breadcrumb, apiPath } from "sanapp-common-ui";
import { CalendarPlus, Clock, Users } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { verifyAppSession } from "@/lib/session";
import { AppShell } from "../../components/AppShell";
import type { SlotItem } from "../../components/BookingClient";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { istDateKey, istMinute, fmtMin } from "@/lib/ist";
import { capLabel } from "@/lib/limits";
import { primaryRoleLabel } from "@/lib/labels";

export const dynamic = "force-dynamic";

export default async function BuildingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const store = await cookies();
  const session = store.get("app4_session")?.value ?? "";
  const me = await verifyAppSession(session);
  if (!me) {
    return <p className="iipe-container">Session not found.</p>;
  }

  const building = await prisma.building.findUnique({
    where: { id },
    include: {
      facilities: {
        where: { active: true },
        orderBy: { name: "asc" },
        include: {
          roleLimits: { select: { role: true, maxMinutes: true } },
          bookings: {
            where: { date: istDateKey(), status: "CONFIRMED" },
            orderBy: { startMin: "asc" },
            include: {
              user: { select: { id: true, username: true, name: true } },
              forUser: { select: { id: true, username: true, name: true } },
            },
          },
        },
      },
    },
  });

  if (!building || !building.active) {
    notFound();
  }

  const nowMin = istMinute();

  return (
    <AppShell me={me} active="home">
      <Breadcrumb
        items={[
          { label: "Facilities", href: "/" },
          { label: building.name },
        ]}
      />

      <h1 className="iipe-page-title">{building.name}</h1>
      <p className="iipe-page-sub">
        {building.description ?? "Institute facility."}
        {building.location ? ` · ${building.location}` : ""}
        {building.code ? ` · Code: ${building.code}` : ""}
      </p>

      {building.facilities.length === 0 ? (
        <Card className="rounded-xl p-8 text-center text-muted-foreground">
          No facilities have been added to this building yet.
        </Card>
      ) : (
        <div className="grid gap-4">
          {building.facilities.map((f) => {
            const slots: SlotItem[] = f.bookings.map((b) => ({
              id: b.id,
              startDate: b.date,
              endDate: b.endDate || b.date,
              startMin: b.startMin,
              endMin: b.endMin,
              bookerName: b.user.name,
              forName: b.forUser?.name ?? null,
            }));
            const maxCap = f.maxMinutes ?? building.maxMinutes;
            return (
              <Card
                key={f.id}
                className="rounded-xl p-5 transition-shadow hover:shadow-md"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="text-lg font-semibold text-foreground">{f.name}</h3>
                      {f.allowedRoles.length > 0 ? (
                        <Badge variant="secondary" className="whitespace-normal">
                          {f.allowedRoles.map((r) => primaryRoleLabel(r)).join(" · ")}
                        </Badge>
                      ) : (
                        <Badge className="bg-accent text-primary border border-primary/20">
                          Open to all
                        </Badge>
                      )}
                    </div>
                    {f.description && (
                      <p className="mt-1.5 text-sm text-muted-foreground">{f.description}</p>
                    )}
                    <div className="mt-2.5 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                      {f.capacity ? (
                        <span className="inline-flex items-center gap-1.5">
                          <Users className="h-3.5 w-3.5 text-primary" />
                          Capacity: <strong className="text-foreground">{f.capacity}</strong>
                        </span>
                      ) : null}
                      {maxCap !== null && maxCap > 0 && (
                        <span className="inline-flex items-center gap-1.5 font-medium text-primary">
                          <Clock className="h-3.5 w-3.5" />
                          Max {capLabel(maxCap)} per booking
                        </span>
                      )}
                    </div>
                  </div>
                  <Button size="sm" asChild className="shrink-0 rounded-lg">
                    <a href={apiPath(`/bookings/${f.id}`)}>
                      <CalendarPlus className="h-4 w-4" />
                      Book a slot
                    </a>
                  </Button>
                </div>

                {slots.length > 0 && (
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-3">
                    <span className="text-xs font-medium text-muted-foreground">Today:</span>
                    {slots.map((s) => (
                      <Badge
                        key={s.id}
                        variant="outline"
                        className="gap-1 border-red-200 bg-red-50 text-red-700"
                        title={s.forName ? `Blocked for ${s.forName}` : undefined}
                      >
                        {fmtMin(s.startMin)}–{fmtMin(s.endMin)} IST · {s.forName ?? s.bookerName}
                      </Badge>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <p className="mt-5 text-xs text-muted-foreground">
        Open a facility to book — the calendar shows 7 days at a time. Drag to select a slot and
        release to add it, including overnight and multi-day blocks. All times are IST (server time).
        Current IST time:{" "}
        {`${String(Math.floor(nowMin / 60)).padStart(2, "0")}:${String(nowMin % 60).padStart(2, "0")}`}.
      </p>
    </AppShell>
  );
}
