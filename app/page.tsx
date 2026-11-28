import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { apiPath } from "sanapp-common-ui";
import { ArrowRight, Building2, Calendar, MapPin } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { verifyAppSession } from "@/lib/session";
import { AppShell } from "./components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { istDateKey } from "@/lib/ist";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const store = await cookies();
  const session = store.get("app4_session")?.value ?? "";
  const me = await verifyAppSession(session);
  if (!me) {
    redirect(process.env.APP_BASE_URL! + "/api/start-oauth");
  }

  const buildings = await prisma.building.findMany({
    where: { active: true },
    orderBy: [{ order: "asc" }, { name: "asc" }],
    include: {
      facilities: {
        where: { active: true },
        select: { id: true, name: true },
      },
    },
  });

  const today = istDateKey();

  return (
    <AppShell me={me} active="home">
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="iipe-page-title">Facilities Booking</h1>
          <p className="iipe-page-sub mb-0">
            Book institute facilities — buildings, rooms and slots. All times are{" "}
            <strong>Indian Standard Time (IST)</strong>. Drag on the calendar to pick a
            slot (15 minutes minimum, with longer blocks based on facility limits).
          </p>
        </div>
        <div className="inline-flex shrink-0 items-center gap-2 rounded-lg border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-xs">
          <Calendar className="h-3.5 w-3.5 text-primary" />
          <span>Today (IST): {today}</span>
        </div>
      </div>

      {params.error && (
        <div className="iipe-alert danger">Sign-in error: {params.error}</div>
      )}

      {buildings.length === 0 ? (
        <Card className="rounded-xl p-8 text-center text-muted-foreground">
          No buildings have been added yet. An app administrator can add them.
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {buildings.map((b) => (
            <a
              key={b.id}
              href={apiPath(`/buildings/${b.id}`)}
              className="group block no-underline"
            >
              <Card className="flex h-full flex-col rounded-xl p-5 transition-all duration-150 group-hover:-translate-y-0.5 group-hover:border-primary/40 group-hover:shadow-md">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
                    <Building2 className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-base font-semibold text-foreground">{b.name}</h3>
                      <Badge variant="secondary" className="shrink-0 font-semibold">
                        {b.facilities.length} facility{b.facilities.length === 1 ? "" : "ies"}
                      </Badge>
                    </div>
                    {b.code && (
                      <p className="mt-0.5 text-xs font-medium text-muted-foreground">{b.code}</p>
                    )}
                  </div>
                </div>

                {b.description && (
                  <p className="mt-3 line-clamp-2 text-sm text-muted-foreground">
                    {b.description}
                  </p>
                )}

                <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3 mt-4 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1 truncate">
                    {b.location ? (
                      <>
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{b.location}</span>
                      </>
                    ) : (
                      "Institute building"
                    )}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-primary">
                    Browse
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </div>
              </Card>
            </a>
          ))}
        </div>
      )}
    </AppShell>
  );
}
