"use client";
import { apiPath } from "sanapp-common-ui";
import { useEffect, useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MultiSearchableSelect } from "@/components/ui/multi-searchable-select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Textarea } from "@/components/ui/textarea";
import { PocManager } from "./PocManager";
import { capLabel } from "@/lib/limits";
import { minuteLabel } from "@/lib/availability";
import { PRIMARY_ROLE_LABELS } from "@/lib/labels";

const PRIMARY_ROLES = ["STAFF_TEACHING", "STAFF_NON_TEACHING", "STUDENT", "SCHOLAR", "GUEST"];

type RoleLimit = { role: string; maxMinutes: number };
type Poc = { userId: string; fromBuilding?: boolean; user: { id: string; name: string; username: string } };
type PersonRow = { userId: string; user: { id: string; name: string; username: string } };

type NotifyConfig = {
  notifyOnSlotBooked: boolean;
  notifyOnAvChange: boolean;
  notifyBookingUser?: boolean;
  notifyForUser?: boolean;
  /** Email the approval people the moment a request is initiated. */
  notifyApproverOnRequest?: boolean;
  notifyEmails: string[];
};

type Facility = {
  id: string;
  name: string;
  description: string | null;
  capacity: number | null;
  allowedRoles: string[];
  blockedRoles: string[];
  blockedUsernames: string[];
  noBlockForOthers: boolean;
  noBlockForOthersRoles: string[];
  noBlockForOthersUsernames: string[];
  maxMinutes: number | null;
  roleLimits: RoleLimit[];
  hasAvSupport: boolean;
  /** LAB facility — a teaching / computer lab. */
  isLab: boolean;
  /** Every booking on this AV facility needs an AV technician. */
  avSupportRequired: boolean;
  /** The bookable hours and closed days (set here or on the Approvals page). */
  openMin: number;
  closeMin: number;
  closedWeekdays: number[];
  closedDates: string[];
  /** A booking on this facility waits for an approval person's decision. */
  requiresApproval: boolean;
  active: boolean;
  pocs: Poc[];
  /** The people who decide requests on this facility. */
  approvers: PersonRow[];
  /** Extra people allowed to see this facility on the dashboard / export it. */
  dashboardViewers: PersonRow[];
  notifyConfig?: NotifyConfig | null;
};

type BuildingWithFacilities = {
  id: string;
  name: string;
  maxMinutes: number | null;
  active: boolean;
  facilities: Facility[];
};

type Person = { username: string; name: string; isAdmin: boolean };

/**
 * Picker for a list of people (a facility's approval people, its extra
 * dashboard viewers).
 *
 * The institute directory is loaded on demand from the admin-only
 * /api/users?kind=all endpoint and offered as a searchable multi-select. The
 * stored value is the username, so somebody who has never signed into this app
 * can still be picked before their first login.
 */
function PeoplePicker({
  value,
  onChange,
  ariaLabel,
  placeholder,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  ariaLabel: string;
  placeholder: string;
}) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(apiPath("/api/users?kind=all"), { cache: "no-store" });
        const data = (await res.json().catch(() => ({}))) as {
          users?: { username?: string; name?: string; isAdmin?: boolean }[];
        };
        if (!alive) return;
        if (!res.ok) {
          setFailed(true);
          setPeople([]);
          return;
        }
        setPeople(
          (data.users ?? []).map((u) => ({
            username: String(u.username ?? ""),
            name: String(u.name ?? u.username ?? ""),
            isAdmin: u.isAdmin === true,
          }))
        );
      } catch {
        if (!alive) return;
        setFailed(true);
        setPeople([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  if (people === null) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading people…
      </p>
    );
  }

  return (
    <div className="grid gap-1">
      <MultiSearchableSelect
        aria-label={ariaLabel}
        value={value}
        onValueChange={onChange}
        options={people.map((p) => ({
          value: p.username,
          label: p.name,
          hint: p.isAdmin ? `@${p.username} · app admin` : `@${p.username}`,
        }))}
        placeholder={placeholder}
        searchPlaceholder="Type a name or username…"
        emptyText="No people match"
      />
      {failed && (
        <p className="text-xs text-red-600">
          Could not load the user directory — please refresh the page and try again.
        </p>
      )}
    </div>
  );
}

export function FacilitiesAdmin({ initialBuildings }: { initialBuildings: BuildingWithFacilities[] }) {
  const [error, setError] = useState<string | null>(null);
  const normalizeBuildings = (value: unknown): BuildingWithFacilities[] => {
    if (!Array.isArray(value)) return [];
    return value.map((building) => {
      const b = (building ?? {}) as Partial<BuildingWithFacilities>;
      return {
        id: String(b.id ?? ""),
        name: String(b.name ?? ""),
        maxMinutes: b.maxMinutes ?? null,
        active: b.active !== false,
        facilities: Array.isArray(b.facilities)
          ? b.facilities.map((facility) => {
              const f = (facility ?? {}) as Partial<Facility>;
              return {
                id: String(f.id ?? ""),
                name: String(f.name ?? ""),
                description: f.description ?? null,
                capacity: f.capacity ?? null,
                allowedRoles: Array.isArray(f.allowedRoles) ? f.allowedRoles : [],
                blockedRoles: Array.isArray(f.blockedRoles) ? f.blockedRoles : [],
                blockedUsernames: Array.isArray(f.blockedUsernames) ? f.blockedUsernames : [],
                noBlockForOthers: Boolean(f.noBlockForOthers),
                noBlockForOthersRoles: Array.isArray(f.noBlockForOthersRoles) ? f.noBlockForOthersRoles : [],
                noBlockForOthersUsernames: Array.isArray(f.noBlockForOthersUsernames) ? f.noBlockForOthersUsernames : [],
                maxMinutes: f.maxMinutes ?? null,
                roleLimits: Array.isArray(f.roleLimits) ? f.roleLimits : [],
                hasAvSupport: Boolean(f.hasAvSupport),
                isLab: Boolean(f.isLab),
                avSupportRequired: Boolean(f.avSupportRequired),
                openMin: Number(f.openMin ?? 0),
                closeMin: Number(f.closeMin ?? 1440),
                closedWeekdays: Array.isArray(f.closedWeekdays) ? f.closedWeekdays : [],
                closedDates: Array.isArray(f.closedDates) ? f.closedDates : [],
                requiresApproval: Boolean(f.requiresApproval),
                active: f.active !== false,
                pocs: Array.isArray(f.pocs) ? f.pocs : [],
                approvers: Array.isArray(f.approvers) ? f.approvers : [],
                dashboardViewers: Array.isArray(f.dashboardViewers) ? f.dashboardViewers : [],
                notifyConfig: (facility as { notifyConfig?: NotifyConfig | null }).notifyConfig ?? null,
              };
            })
          : [],
      };
    });
  };

  const normalizedInitialBuildings = normalizeBuildings(initialBuildings);
  const [buildings, setBuildings] = useState<BuildingWithFacilities[]>(normalizedInitialBuildings);
  const [buildingId, setBuildingId] = useState(normalizedInitialBuildings[0]?.id ?? "");

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [capacity, setCapacity] = useState("");
  const [allowedRoles, setAllowedRoles] = useState<string[]>([]);
  const [blockedRoles, setBlockedRoles] = useState<string[]>([]);
  const [blockedUsernames, setBlockedUsernames] = useState<string[]>([]);
  const [noBlockForOthers, setNoBlockForOthers] = useState(false);
  const [noBlockForOthersRoles, setNoBlockForOthersRoles] = useState<string[]>([]);
  const [noBlockForOthersUsernames, setNoBlockForOthersUsernames] = useState<string[]>([]);
  const [maxMinutes, setMaxMinutes] = useState("");
  const [roleLimits, setRoleLimits] = useState<Record<string, string>>({});
  const [hasAvSupport, setHasAvSupport] = useState(false);
  const [isLab, setIsLab] = useState(false);
  const [avSupportRequired, setAvSupportRequired] = useState(false);
  const [active, setActive] = useState(true);
  // The approval people are emailed the moment a request is initiated, unless
  // the admin turns this off.
  const [notifyApproverOnRequest, setNotifyApproverOnRequest] = useState(true);
  const [notifyOnSlotBooked, setNotifyOnSlotBooked] = useState(false);
  const [notifyOnAvChange, setNotifyOnAvChange] = useState(false);
  const [notifyBookingUser, setNotifyBookingUser] = useState(false);
  const [notifyForUser, setNotifyForUser] = useState(false);
  const [notifyEmails, setNotifyEmails] = useState("");
  const [requiresApproval, setRequiresApproval] = useState(false);
  const [pocUsernames, setPocUsernames] = useState<string[]>([]);
  const [approverUsernames, setApproverUsernames] = useState<string[]>([]);
  const [viewerUsernames, setViewerUsernames] = useState<string[]>([]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<Record<string, unknown>>({});

  async function reload() {
    try {
      const res = await fetch(apiPath("/api/buildings?all=1"), { cache: "no-store" });
      const data = await res.json().catch(() => ({} as { buildings?: unknown }));
      if (!res.ok) {
        setError((data as { error?: string }).error ?? "Could not reload buildings");
        return;
      }
      const next = normalizeBuildings((data as { buildings?: unknown }).buildings);
      if (next.length === 0 && Array.isArray((data as { buildings?: unknown }).buildings) && (data as { buildings: unknown[] }).buildings.length > 0) {
        setError("Could not reload buildings");
        return;
      }
      setBuildings(next);
      setBuildingId((prev) => prev || next[0]?.id || "");
    } catch {
      setError("Could not reload buildings");
    }
  }
  useEffect(() => {
    // initial state comes from the server render; nothing to fetch
  }, []);

  const building = buildings.find((b) => b.id === buildingId);

  function toggleRole(r: string) {
    setAllowedRoles((prev) => (prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]));
  }

  function toggleBlockedRole(r: string) {
    setBlockedRoles((prev) => (prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]));
  }

  function toggleNoBlockRole(r: string) {
    setNoBlockForOthersRoles((prev) => (prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]));
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch(apiPath("/api/facilities"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        buildingId,
        name,
        description: description.trim() || null,
        capacity: capacity ? Number(capacity) : null,
        allowedRoles,
        blockedRoles,
        blockedUsernames,
        noBlockForOthers,
        noBlockForOthersRoles,
        noBlockForOthersUsernames,
        maxMinutes: maxMinutes === "" ? null : Number(maxMinutes),
        hasAvSupport,
        isLab,
        active,
        // "AV support required" only exists on an AV facility.
        avSupportRequired: hasAvSupport && avSupportRequired,
        requiresApproval,
        pocUsernames,
        approverUsernames,
        dashboardViewerUsernames: viewerUsernames,
        notifyOnSlotBooked,
        notifyOnAvChange,
        notifyBookingUser,
        notifyForUser,
        notifyApproverOnRequest,
        notifyEmails,
        roleLimits: Object.entries(roleLimits)
          .filter(([, v]) => v !== "" && Number(v) > 0)
          .map(([role, v]) => ({ role, maxMinutes: Number(v) })),
      }),
    });
    const data = await res.json();
    if (!res.ok) return setError(data.error ?? "Could not create facility");
    setError(null);
    setName(""); setDescription(""); setCapacity(""); setAllowedRoles([]);
    setBlockedRoles([]); setBlockedUsernames([]); setNoBlockForOthers(false);
    setNoBlockForOthersRoles([]); setNoBlockForOthersUsernames([]);
    setMaxMinutes(""); setRoleLimits({}); setHasAvSupport(false);
    setIsLab(false); setAvSupportRequired(false); setActive(true);
    setNotifyOnSlotBooked(false); setNotifyOnAvChange(false);
    setNotifyBookingUser(false); setNotifyForUser(false); setNotifyApproverOnRequest(true); setNotifyEmails("");
    setRequiresApproval(false); setPocUsernames([]); setApproverUsernames([]); setViewerUsernames([]);
    await reload();
  }

  async function patchFacility(id: string, fields: Record<string, unknown>) {
    try {
      const res = await fetch(apiPath("/api/facilities"), {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, ...fields }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Could not update facility");
        return;
      }
      setError(null);
      await reload();
    } catch {
      setError("Could not update facility");
    }
  }

  async function deleteFacility(id: string) {
    if (!confirm("Delete this facility? This cannot be undone.")) return;
    try {
      const res = await fetch(apiPath("/api/facilities"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op: "delete", id }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Could not delete facility");
        return;
      }
      setError(null);
      await reload();
    } catch {
      setError("Could not delete facility");
    }
  }

  function startEdit(f: Facility) {
    setEditingId(f.id);
    setEditForm({
      name: f.name,
      description: f.description ?? "",
      capacity: f.capacity ? String(f.capacity) : "",
      allowedRoles: f.allowedRoles,
      blockedRoles: f.blockedRoles,
      blockedUsernames: f.blockedUsernames,
      noBlockForOthers: f.noBlockForOthers,
      noBlockForOthersRoles: f.noBlockForOthersRoles,
      noBlockForOthersUsernames: f.noBlockForOthersUsernames,
      maxMinutes: f.maxMinutes ? String(f.maxMinutes) : "",
      hasAvSupport: f.hasAvSupport,
      isLab: f.isLab,
      avSupportRequired: f.avSupportRequired,
      active: f.active,
      requiresApproval: f.requiresApproval,
      approverUsernames: f.approvers.map((a) => a.user.username),
      dashboardViewerUsernames: f.dashboardViewers.map((v) => v.user.username),
      roleLimits: Object.fromEntries(f.roleLimits.map((r) => [r.role, String(r.maxMinutes)])),
      notifyOnSlotBooked: f.notifyConfig?.notifyOnSlotBooked ?? false,
      notifyOnAvChange: f.notifyConfig?.notifyOnAvChange ?? false,
      notifyBookingUser: f.notifyConfig?.notifyBookingUser ?? false,
      notifyForUser: f.notifyConfig?.notifyForUser ?? false,
      notifyApproverOnRequest: f.notifyConfig?.notifyApproverOnRequest ?? true,
      notifyEmails: (f.notifyConfig?.notifyEmails ?? []).join(", "),
    });
  }

  function saveEdit(f: Facility) {
    void patchFacility(f.id, {
      name: String(editForm.name ?? f.name).trim() || f.name,
      description: String(editForm.description ?? "").trim() || null,
      capacity: editForm.capacity === "" ? null : Number(editForm.capacity),
      allowedRoles: Array.isArray(editForm.allowedRoles) ? editForm.allowedRoles : f.allowedRoles,
      blockedRoles: Array.isArray(editForm.blockedRoles) ? editForm.blockedRoles : f.blockedRoles,
      blockedUsernames: Array.isArray(editForm.blockedUsernames) ? editForm.blockedUsernames : f.blockedUsernames,
      noBlockForOthers: Boolean(editForm.noBlockForOthers),
      noBlockForOthersRoles: Array.isArray(editForm.noBlockForOthersRoles)
        ? editForm.noBlockForOthersRoles
        : f.noBlockForOthersRoles,
      noBlockForOthersUsernames: Array.isArray(editForm.noBlockForOthersUsernames)
        ? editForm.noBlockForOthersUsernames
        : f.noBlockForOthersUsernames,
      maxMinutes: editForm.maxMinutes === "" || editForm.maxMinutes === null ? null : Number(editForm.maxMinutes),
      hasAvSupport: Boolean(editForm.hasAvSupport),
      isLab: Boolean(editForm.isLab),
      active: Boolean(editForm.active),
      avSupportRequired:
        Boolean(editForm.hasAvSupport) && Boolean(editForm.avSupportRequired),
      requiresApproval: Boolean(editForm.requiresApproval),
      approverUsernames: (editForm.approverUsernames as string[]) ?? [],
      dashboardViewerUsernames: (editForm.dashboardViewerUsernames as string[]) ?? [],
      roleLimits: Object.entries((editForm.roleLimits as Record<string, string>) ?? {})
        .filter(([, v]) => v !== "" && Number(v) > 0)
        .map(([role, v]) => ({ role, maxMinutes: Number(v) })),
      notifyOnSlotBooked: Boolean(editForm.notifyOnSlotBooked),
      notifyOnAvChange: Boolean(editForm.notifyOnAvChange),
      notifyBookingUser: Boolean(editForm.notifyBookingUser),
      notifyForUser: Boolean(editForm.notifyForUser),
      notifyApproverOnRequest: Boolean(editForm.notifyApproverOnRequest),
      notifyEmails: String(editForm.notifyEmails ?? ""),
    });
    setEditingId(null);
  }

  if (buildings.length === 0) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          No buildings yet — add one on the <a className="text-primary underline" href={apiPath("/admin/buildings")}>Buildings &amp; POCs</a> page first.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid gap-4">
      {error && (
        <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid w-72 gap-1.5">
          <Label>Building</Label>
          <SearchableSelect
            value={buildingId}
            onValueChange={setBuildingId}
            options={buildings.map((b) => ({ value: b.id, label: b.name }))}
            placeholder="Select building"
            searchPlaceholder="Type a building name…"
            aria-label="Building"
          />
        </div>
      </div>

      <Card>
        <CardContent className="p-5">
          <h3 className="mb-3 font-semibold">Add a facility to {building?.name}</h3>
          <form onSubmit={create} className="grid gap-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="grid gap-1.5">
                <Label>Facility name *</Label>
                <Input value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
              <div className="grid gap-1.5">
                <Label>Capacity</Label>
                <Input type="number" min={1} value={capacity} onChange={(e) => setCapacity(e.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label>Max booking (minutes)</Label>
                <Input type="number" min={15} step={15} value={maxMinutes} onChange={(e) => setMaxMinutes(e.target.value)} placeholder="blank = no limit" />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label>Description</Label>
              <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label>Who may book (primary roles — none selected means everyone)</Label>
              <div className="flex flex-wrap gap-4">
                {PRIMARY_ROLES.map((r) => (
                  <label key={r} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={allowedRoles.includes(r)} onCheckedChange={() => toggleRole(r)} />
                    {PRIMARY_ROLE_LABELS[r] ?? r}
                  </label>
                ))}
              </div>
            </div>
            <div className="rounded-md border border-amber-200 bg-amber-50/40 p-3 grid gap-3">
              <div>
                <Label className="text-sm font-semibold">Access overrides</Label>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Override role access for specific users or roles on this facility.
                </p>
              </div>
              <div className="grid gap-2">
                <Label className="text-xs font-medium">
                  Deny booking access (cannot book for self or block for others)
                </Label>
                <p className="text-xs text-muted-foreground">
                  Users or roles added here cannot book slots for themselves or block slots for others, even if their primary role is allowed above.
                </p>
                <div className="flex flex-wrap gap-4">
                  {PRIMARY_ROLES.map((r) => (
                    <label key={r} className="flex items-center gap-2 text-xs">
                      <Checkbox checked={blockedRoles.includes(r)} onCheckedChange={() => toggleBlockedRole(r)} />
                      {PRIMARY_ROLE_LABELS[r] ?? r}
                    </label>
                  ))}
                </div>
                <PeoplePicker
                  ariaLabel="Users denied booking access"
                  placeholder="Search and pick users to deny booking access…"
                  value={blockedUsernames}
                  onChange={setBlockedUsernames}
                />
              </div>
              <div className="grid gap-2 border-t pt-2.5">
                <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                  <Checkbox
                    checked={!noBlockForOthers}
                    onCheckedChange={(v) => {
                      const allow = v === true;
                      setNoBlockForOthers(!allow);
                      if (!allow) {
                        setNoBlockForOthersRoles([]);
                        setNoBlockForOthersUsernames([]);
                      }
                    }}
                    className="mt-0.5"
                  />
                  <div>
                    <span>Allow blocking slots for another user</span>
                    <p className="text-xs text-muted-foreground font-normal mt-0.5">
                      When unchecked, only self-booking is allowed on this facility (no &ldquo;Block these slots for another user&rdquo; option). When checked, you can optionally restrict specific roles or users below.
                    </p>
                  </div>
                </label>
                {!noBlockForOthers && (
                  <div className="grid gap-2 pl-6">
                    <Label className="text-[11px] font-medium text-muted-foreground">
                      Optional: restrict specific roles or users from blocking for others
                    </Label>
                    <div className="flex flex-wrap gap-4">
                      {PRIMARY_ROLES.map((r) => (
                        <label key={r} className="flex items-center gap-2 text-xs">
                          <Checkbox
                            checked={noBlockForOthersRoles.includes(r)}
                            onCheckedChange={() => toggleNoBlockRole(r)}
                          />
                          {PRIMARY_ROLE_LABELS[r] ?? r}
                        </label>
                      ))}
                    </div>
                    <PeoplePicker
                      ariaLabel="Users restricted from blocking for others"
                      placeholder="Search and pick users who cannot block slots for others…"
                      value={noBlockForOthersUsernames}
                      onChange={setNoBlockForOthersUsernames}
                    />
                  </div>
                )}
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label>Per-role max duration (minutes) — optional, overrides the facility max</Label>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {PRIMARY_ROLES.map((r) => (
                  <div key={r} className="grid gap-1">
                    <Label className="text-xs">{PRIMARY_ROLE_LABELS[r] ?? r}</Label>
                    <Input type="number" min={15} step={15} placeholder="blank = no cap"
                      value={roleLimits[r] ?? ""}
                      onChange={(e) => setRoleLimits((p) => ({ ...p, [r]: e.target.value }))} />
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-md border p-3 bg-muted/20 grid gap-3">
              <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                <Checkbox
                  checked={isLab}
                  onCheckedChange={(v) => {
                    const on = v === true;
                    setIsLab(on);
                    // LAB and AV are mutually exclusive — a facility is one or the other.
                    if (on) {
                      setHasAvSupport(false);
                      setAvSupportRequired(false);
                    }
                  }}
                  className="mt-0.5"
                />
                <div>
                  <span>LAB facility</span>
                  <p className="text-xs text-muted-foreground font-normal mt-0.5">
                    A teaching / computer lab. Shown as a “LAB facility” badge wherever this facility
                    is listed.
                  </p>
                </div>
              </label>
              <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                <Checkbox
                  checked={hasAvSupport}
                  onCheckedChange={(v) => {
                    const on = v === true;
                    setHasAvSupport(on);
                    // Taking the AV facility away takes "AV support required" with it.
                    if (!on) setAvSupportRequired(false);
                    // LAB and AV are mutually exclusive — a facility is one or the other.
                    if (on) setIsLab(false);
                  }}
                  className="mt-0.5"
                />
                <div>
                  <span>AV facility</span>
                  <p className="text-xs text-muted-foreground font-normal mt-0.5">
                    This facility has an AV setup, so users booking it can request on-site AV
                    technician support.
                  </p>
                </div>
              </label>
              {/* Only offered on an AV facility — the second checkbox appears
                  the moment "AV facility" is ticked. */}
              {hasAvSupport && (
                <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer pl-6">
                  <Checkbox
                    checked={avSupportRequired}
                    onCheckedChange={(v) => setAvSupportRequired(v === true)}
                    className="mt-0.5"
                  />
                  <div>
                    <span>AV support required</span>
                    <p className="text-xs text-muted-foreground font-normal mt-0.5">
                      Every booking on this AV facility needs the AV technician — the booker cannot
                      turn the support request off.
                    </p>
                  </div>
                </label>
              )}
              <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                <Checkbox
                  checked={active}
                  onCheckedChange={(v) => setActive(v === true)}
                  className="mt-0.5"
                />
                <div>
                  <span>Active</span>
                  <p className="text-xs text-muted-foreground font-normal mt-0.5">
                    Inactive facilities are hidden from bookers and cannot be booked.
                  </p>
                </div>
              </label>
            </div>
            <div className="rounded-md border p-3 bg-muted/20 grid gap-3">
              <div className="text-sm font-semibold">Approval before a slot is confirmed</div>
              <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                <Checkbox
                  checked={requiresApproval}
                  onCheckedChange={(v) => setRequiresApproval(v === true)}
                  className="mt-0.5"
                />
                <div>
                  <span>Require approval before a slot is confirmed</span>
                  <p className="text-xs text-muted-foreground font-normal mt-0.5">
                    A slot requested on this facility is held as “Awaiting approval” (amber, and a
                    different colour from a confirmed booking) until one of the approval people
                    confirms it — the slot is blocked for everybody else meanwhile, and it is freed
                    again if the request is declined. The approval people are emailed the moment a
                    request is made, and the person who asked is emailed the decision. Only the app
                    administrator and this facility&apos;s approval people book a slot directly;
                    everybody else, POCs included, submits a request.
                  </p>
                </div>
              </label>
              {requiresApproval && (
                <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                  <Checkbox
                    checked={notifyApproverOnRequest}
                    onCheckedChange={(v) => setNotifyApproverOnRequest(v === true)}
                    className="mt-0.5"
                  />
                  <div>
                    <span>Approver will be notified when a slot request is initiated</span>
                    <p className="text-xs text-muted-foreground font-normal mt-0.5">
                      The moment somebody submits a slot request, this facility&apos;s approval people
                      are emailed automatically.
                    </p>
                  </div>
                </label>
              )}
              <div className="grid gap-1.5">
                <Label>Facility POCs (optional)</Label>
                <PeoplePicker
                  ariaLabel="Facility POCs"
                  placeholder="Search and pick POCs for this facility…"
                  value={pocUsernames}
                  onChange={setPocUsernames}
                />
                <p className="text-xs text-muted-foreground">
                  POCs manage this facility&apos;s availability, can block slots for other users, and see it on the dashboard. You can also add/remove POCs later on the facility card.
                </p>
              </div>
              <div className="grid gap-1.5">
                <Label>Approval people</Label>
                <PeoplePicker
                  ariaLabel="Approval people"
                  placeholder="Search and pick the approval people…"
                  value={approverUsernames}
                  onChange={setApproverUsernames}
                />
                <p className="text-xs text-muted-foreground">
                  They decide requests on this facility and always see it on the dashboard. If nobody
                  is listed, the facility POCs, its building POCs and app admins can decide — so the
                  facility never blocks.
                </p>
              </div>
              <div className="grid gap-1.5">
                <Label>Dashboard viewers for this facility</Label>
                <PeoplePicker
                  ariaLabel="Dashboard viewers for this facility"
                  placeholder="Search and pick people…"
                  value={viewerUsernames}
                  onChange={setViewerUsernames}
                />
                <p className="text-xs text-muted-foreground">
                  These people may open the bookings dashboard and download this facility&apos;s booking
                  history. POCs and approval people already have access.
                </p>
              </div>
            </div>
            <div className="rounded-md border p-3 bg-muted/20 grid gap-3">
              <div className="text-sm font-semibold">Email notifications for this facility</div>
              <p className="text-xs text-muted-foreground -mt-2">
                The app admin decides who gets notified. Everyone receives one email per booking —
                with the booking ID, facility, slot times in IST on the 24-hour clock, description
                and AV status. When another slot joins the same booking, the same notification is
                updated with the full slot list instead of sending a second mail.
              </p>
              <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                <Checkbox checked={notifyOnSlotBooked} onCheckedChange={(v) => setNotifyOnSlotBooked(v === true)} className="mt-0.5" />
                <div>
                  <span>Notify when a slot is booked, edited or cancelled</span>
                  <p className="text-xs text-muted-foreground font-normal mt-0.5">
                    Every booking on this facility emails the notifiers below.
                  </p>
                </div>
              </label>
              <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                <Checkbox checked={notifyOnAvChange} onCheckedChange={(v) => setNotifyOnAvChange(v === true)} className="mt-0.5" />
                <div>
                  <span>Notify when AV support is added, edited or removed on a booking</span>
                  <p className="text-xs text-muted-foreground font-normal mt-0.5">
                    AV-technician request changes on any booking of this facility.
                  </p>
                </div>
              </label>
              <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                <Checkbox checked={notifyBookingUser} onCheckedChange={(v) => setNotifyBookingUser(v === true)} className="mt-0.5" />
                <div>
                  <span>Email the person who made the booking</span>
                  <p className="text-xs text-muted-foreground font-normal mt-0.5">
                    Whoever books this facility gets their own copy automatically whenever their
                    booking is created, edited or cancelled.
                  </p>
                </div>
              </label>
              <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                <Checkbox checked={notifyForUser} onCheckedChange={(v) => setNotifyForUser(v === true)} className="mt-0.5" />
                <div>
                  <span>Email the person a booking is made on behalf of</span>
                  <p className="text-xs text-muted-foreground font-normal mt-0.5">
                    When a POC or app admin blocks a slot for someone else, that person receives the
                    notification as well.
                  </p>
                </div>
              </label>
              <div className="grid gap-1.5">
                <Label>Notifier email addresses</Label>
                <Textarea
                  rows={2}
                  placeholder="notifier1@iipe.ac.in, notifier2@iipe.ac.in"
                  value={notifyEmails}
                  onChange={(e) => setNotifyEmails(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Comma or line separated. Notifications are sent only when at least one address is set.
                </p>
              </div>
            </div>
            <div><Button type="submit">Add facility</Button></div>
          </form>
        </CardContent>
      </Card>

      {building?.facilities.map((f) => {
        const effMax = f.maxMinutes;
        return (
          <Card key={f.id} className={f.active ? undefined : "opacity-60"}>
            <CardContent className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="font-semibold">
                    {f.name} {!f.active && <Badge variant="outline">inactive</Badge>}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    {building.name}{f.capacity ? ` · capacity ${f.capacity}` : ""}
                  </p>
                  <p className="mt-1 text-xs font-medium text-primary">
                    Max {effMax !== null ? capLabel(effMax) : "No limit"} per booking
                  </p>
                  {f.roleLimits.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {f.roleLimits.map((rl) => (
                        <Badge key={rl.role} variant="outline" className="text-primary">
                          {PRIMARY_ROLE_LABELS[rl.role] ?? rl.role}: {capLabel(rl.maxMinutes)}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {f.roleLimits.length === 0 && f.maxMinutes === null && (
                    <p className="mt-1 text-xs text-muted-foreground">No booking time limit — any duration is allowed.</p>
                  )}
                  {f.description && <p className="mt-1 text-sm text-muted-foreground">{f.description}</p>}
                  <div className="mt-2 flex flex-wrap gap-1.5 items-center">
                    {f.hasAvSupport && (
                      <Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-900 font-medium">
                        AV Support Allowed
                      </Badge>
                    )}
                    {f.isLab && (
                      <Badge variant="outline" className="border-sky-400 bg-sky-50 text-sky-900 font-medium">
                        LAB facility
                      </Badge>
                    )}
                    {f.avSupportRequired && (
                      <Badge variant="outline" className="border-amber-500 bg-amber-100 text-amber-950 font-medium">
                        AV support required
                      </Badge>
                    )}
                    {(f.openMin > 0 || f.closeMin < 1440 || f.closedWeekdays.length > 0 || f.closedDates.length > 0) && (
                      <Badge variant="outline" className="border-sky-400 bg-sky-50 text-sky-900 font-medium">
                        {f.openMin > 0 || f.closeMin < 1440
                          ? `Bookable ${minuteLabel(f.openMin)}–${minuteLabel(f.closeMin)}`
                          : "Bookable all day"}
                        {f.closedWeekdays.length > 0
                          ? ` · ${f.closedWeekdays.length} closed weekday${f.closedWeekdays.length === 1 ? "" : "s"}`
                          : ""}
                        {f.closedDates.length > 0
                          ? ` · ${f.closedDates.length} closed date${f.closedDates.length === 1 ? "" : "s"}`
                          : ""}
                      </Badge>
                    )}
                    {f.requiresApproval && (
                      <Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-900 font-medium">
                        Approval required
                        {f.approvers.length > 0
                          ? ` · ${f.approvers.length} approval ${f.approvers.length === 1 ? "person" : "people"}`
                          : " · POCs and admins decide"}
                      </Badge>
                    )}
                    {f.dashboardViewers.length > 0 && (
                      <Badge variant="outline" className="border-sky-400 bg-sky-50 text-sky-900 font-medium">
                        Dashboard: {f.dashboardViewers.length} extra viewer{f.dashboardViewers.length === 1 ? "" : "s"}
                      </Badge>
                    )}
                    {f.notifyConfig && (f.notifyConfig.notifyOnSlotBooked || f.notifyConfig.notifyOnAvChange || f.notifyConfig.notifyBookingUser || f.notifyConfig.notifyForUser) && (
                      <Badge variant="outline" className="border-sky-400 bg-sky-50 text-sky-900 font-medium">
                        Notify: {[
                          f.notifyConfig.notifyOnSlotBooked ? "bookings" : null,
                          f.notifyConfig.notifyOnAvChange ? "AV changes" : null,
                          f.notifyConfig.notifyBookingUser ? "booking user" : null,
                          f.notifyConfig.notifyForUser ? "on-behalf user" : null,
                        ].filter(Boolean).join(" + ")}
                        {f.notifyConfig.notifyEmails.length > 0
                          ? ` → ${f.notifyConfig.notifyEmails.length} notifier email${f.notifyConfig.notifyEmails.length === 1 ? "" : "s"}`
                          : ""}
                      </Badge>
                    )}
                    {f.allowedRoles.length === 0 ? (
                      <Badge>Open to all</Badge>
                    ) : (
                      f.allowedRoles.map((r) => <Badge key={r} variant="secondary">{PRIMARY_ROLE_LABELS[r] ?? r}</Badge>)
                    )}
                    {(f.blockedRoles.length > 0 || f.blockedUsernames.length > 0) && (
                      <Badge variant="outline" className="border-red-300 bg-red-50 text-red-800">
                        Booking denied:{" "}
                        {[
                          f.blockedRoles.length > 0 ? `${f.blockedRoles.length} role${f.blockedRoles.length === 1 ? "" : "s"}` : null,
                          f.blockedUsernames.length > 0 ? `${f.blockedUsernames.length} user${f.blockedUsernames.length === 1 ? "" : "s"}` : null,
                        ].filter(Boolean).join(" · ")}
                      </Badge>
                    )}
                    {f.noBlockForOthers && (
                      <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">
                        No block for others
                        {f.noBlockForOthersRoles.length > 0 || f.noBlockForOthersUsernames.length > 0
                          ? ` (${[
                              f.noBlockForOthersRoles.length > 0 ? `${f.noBlockForOthersRoles.length} role${f.noBlockForOthersRoles.length === 1 ? "" : "s"}` : null,
                              f.noBlockForOthersUsernames.length > 0 ? `${f.noBlockForOthersUsernames.length} user${f.noBlockForOthersUsernames.length === 1 ? "" : "s"}` : null,
                            ].filter(Boolean).join(" · ")})`
                          : " (all)"}
                      </Badge>
                    )}
                  </div>

                  {editingId === f.id && (
                    <div className="mt-3 grid gap-3 rounded-md border p-3">
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="grid gap-1">
                          <Label className="text-xs">Name</Label>
                          <Input value={String(editForm.name ?? "")} onChange={(e) => setEditForm((p) => ({ ...p, name: e.target.value }))} />
                        </div>
                        <div className="grid gap-1">
                          <Label className="text-xs">Capacity</Label>
                          <Input type="number" min={1} value={String(editForm.capacity ?? "")} onChange={(e) => setEditForm((p) => ({ ...p, capacity: e.target.value }))} />
                        </div>
                        <div className="grid gap-1">
                          <Label className="text-xs">Max booking (minutes)</Label>
                          <Input type="number" min={15} step={15} value={String(editForm.maxMinutes ?? "")} onChange={(e) => setEditForm((p) => ({ ...p, maxMinutes: e.target.value }))} placeholder="blank = no limit" />
                        </div>
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-xs">Description</Label>
                        <Textarea rows={2} value={String(editForm.description ?? "")} onChange={(e) => setEditForm((p) => ({ ...p, description: e.target.value }))} />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-xs">Who may book</Label>
                        <div className="flex flex-wrap gap-3">
                          {PRIMARY_ROLES.map((r) => {
                            const arr = (editForm.allowedRoles as string[]) ?? [];
                            return (
                              <label key={r} className="flex items-center gap-1.5 text-xs">
                                <Checkbox
                                  checked={arr.includes(r)}
                                  onCheckedChange={(v) =>
                                    setEditForm((p) => ({
                                      ...p,
                                      allowedRoles: v ? [...arr, r] : arr.filter((x) => x !== r),
                                    }))
                                  }
                                />
                                {PRIMARY_ROLE_LABELS[r] ?? r}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                      <div className="rounded-md border border-amber-200 bg-amber-50/40 p-2.5 grid gap-2.5">
                        <Label className="text-xs font-semibold">Access overrides</Label>
                        <div className="grid gap-1.5">
                          <Label className="text-[11px] font-medium">
                            Deny booking access (cannot book for self or block for others)
                          </Label>
                          <div className="flex flex-wrap gap-3">
                            {PRIMARY_ROLES.map((r) => {
                              const arr = (editForm.blockedRoles as string[]) ?? [];
                              return (
                                <label key={r} className="flex items-center gap-1.5 text-xs">
                                  <Checkbox
                                    checked={arr.includes(r)}
                                    onCheckedChange={(v) =>
                                      setEditForm((p) => ({
                                        ...p,
                                        blockedRoles: v ? [...arr, r] : arr.filter((x) => x !== r),
                                      }))
                                    }
                                  />
                                  {PRIMARY_ROLE_LABELS[r] ?? r}
                                </label>
                              );
                            })}
                          </div>
                          <PeoplePicker
                            ariaLabel="Users denied booking access"
                            placeholder="Search and pick users to deny booking access…"
                            value={(editForm.blockedUsernames as string[]) ?? []}
                            onChange={(v) => setEditForm((p) => ({ ...p, blockedUsernames: v }))}
                          />
                        </div>
                        <div className="grid gap-1.5 border-t pt-2">
                          <label className="flex items-start gap-2 text-xs font-medium cursor-pointer">
                            <Checkbox
                              checked={!Boolean(editForm.noBlockForOthers)}
                              onCheckedChange={(v) => {
                                const allow = v === true;
                                setEditForm((p) => ({
                                  ...p,
                                  noBlockForOthers: !allow,
                                  ...(!allow ? { noBlockForOthersRoles: [], noBlockForOthersUsernames: [] } : {}),
                                }));
                              }}
                              className="mt-0.5"
                            />
                            <div>
                              <span>Allow blocking slots for another user</span>
                              <p className="text-[11px] text-muted-foreground font-normal">
                                Unchecked = only self-booking happens on this facility. Checked = eligible POCs/approvers can block for others (with optional role/user restrictions below).
                              </p>
                            </div>
                          </label>
                          {!Boolean(editForm.noBlockForOthers) && (
                            <div className="grid gap-1.5 pl-5">
                              <Label className="text-[11px] text-muted-foreground">
                                Optional: restrict specific roles or users from blocking for others
                              </Label>
                              <div className="flex flex-wrap gap-3">
                                {PRIMARY_ROLES.map((r) => {
                                  const arr = (editForm.noBlockForOthersRoles as string[]) ?? [];
                                  return (
                                    <label key={r} className="flex items-center gap-1.5 text-xs">
                                      <Checkbox
                                        checked={arr.includes(r)}
                                        onCheckedChange={(v) =>
                                          setEditForm((p) => ({
                                            ...p,
                                            noBlockForOthersRoles: v ? [...arr, r] : arr.filter((x) => x !== r),
                                          }))
                                        }
                                      />
                                      {PRIMARY_ROLE_LABELS[r] ?? r}
                                    </label>
                                  );
                                })}
                              </div>
                              <PeoplePicker
                                ariaLabel="Users restricted from blocking for others"
                                placeholder="Search and pick users who cannot block slots for others…"
                                value={(editForm.noBlockForOthersUsernames as string[]) ?? []}
                                onChange={(v) => setEditForm((p) => ({ ...p, noBlockForOthersUsernames: v }))}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-xs">Per-role max (minutes)</Label>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                          {PRIMARY_ROLES.map((r) => (
                            <Input
                              key={r}
                              type="number"
                              min={15}
                              step={15}
                              placeholder={PRIMARY_ROLE_LABELS[r] ?? r}
                              value={String(((editForm.roleLimits as Record<string, string>) ?? {})[r] ?? "")}
                              onChange={(e) =>
                                setEditForm((p) => ({
                                  ...p,
                                  roleLimits: { ...((p.roleLimits as Record<string, string>) ?? {}), [r]: e.target.value },
                                }))
                              }
                            />
                          ))}
                        </div>
                      </div>
                      <div className="rounded-md border p-2.5 bg-muted/20 grid gap-2">
                        <label className="flex items-start gap-2 text-xs font-medium cursor-pointer">
                          <Checkbox
                            checked={Boolean(editForm.isLab)}
                            onCheckedChange={(v) =>
                              setEditForm((p) => ({
                                ...p,
                                isLab: v === true,
                                // LAB and AV are mutually exclusive.
                                ...(v === true ? { hasAvSupport: false, avSupportRequired: false } : {}),
                              }))
                            }
                            className="mt-0.5"
                          />
                          <div>
                            <span>LAB facility</span>
                            <p className="text-[11px] text-muted-foreground font-normal">
                              A teaching / computer lab.
                            </p>
                          </div>
                        </label>
                        <label className="flex items-start gap-2 text-xs font-medium cursor-pointer">
                          <Checkbox
                            checked={Boolean(editForm.hasAvSupport)}
                            onCheckedChange={(v) =>
                              setEditForm((p) => ({
                                ...p,
                                hasAvSupport: v === true,
                                ...(v === true
                                  ? { isLab: false }
                                  : { avSupportRequired: false }),
                              }))
                            }
                            className="mt-0.5"
                          />
                          <div>
                            <span>AV facility</span>
                            <p className="text-[11px] text-muted-foreground font-normal">
                              Users booking this facility can request AV technician assistance.
                            </p>
                          </div>
                        </label>
                        {Boolean(editForm.hasAvSupport) && (
                          <label className="flex items-start gap-2 text-xs font-medium cursor-pointer pl-5">
                            <Checkbox
                              checked={Boolean(editForm.avSupportRequired)}
                              onCheckedChange={(v) =>
                                setEditForm((p) => ({ ...p, avSupportRequired: v === true }))
                              }
                              className="mt-0.5"
                            />
                            <div>
                              <span>AV support required</span>
                              <p className="text-[11px] text-muted-foreground font-normal">
                                Every booking on this AV facility needs the AV technician.
                              </p>
                            </div>
                          </label>
                        )}
                        <label className="flex items-start gap-2 text-xs font-medium cursor-pointer">
                          <Checkbox
                            checked={editForm.active !== false}
                            onCheckedChange={(v) => setEditForm((p) => ({ ...p, active: v === true }))}
                            className="mt-0.5"
                          />
                          <div>
                            <span>Active</span>
                            <p className="text-[11px] text-muted-foreground font-normal">
                              Inactive facilities are hidden from bookers and cannot be booked.
                            </p>
                          </div>
                        </label>
                      </div>
                      <div className="rounded-md border p-2.5 bg-muted/20 grid gap-3">
                        <div className="text-xs font-semibold">Approval before a slot is confirmed</div>
                        <label className="flex items-start gap-2 text-xs font-medium cursor-pointer">
                          <Checkbox
                            checked={Boolean(editForm.requiresApproval)}
                            onCheckedChange={(v) => setEditForm((p) => ({ ...p, requiresApproval: v === true }))}
                            className="mt-0.5"
                          />
                          <div>
                            <span>Require approval before a slot is confirmed</span>
                            <p className="text-[11px] text-muted-foreground font-normal">
                              Requested slots are held as “Awaiting approval” until an approval person
                              confirms them — the slot is blocked for everybody else meanwhile. The
                              approval people are emailed each request (when the switch below is on),
                              the requester is emailed the decision, and moving an already-confirmed
                              slot on this facility asks for approval again. Only the app administrator
                              and the approval people book directly; POCs must request too.
                            </p>
                          </div>
                        </label>
                        {Boolean(editForm.requiresApproval) && (
                          <label className="flex items-start gap-2 text-xs font-medium cursor-pointer">
                            <Checkbox
                              checked={editForm.notifyApproverOnRequest !== false}
                              onCheckedChange={(v) =>
                                setEditForm((p) => ({ ...p, notifyApproverOnRequest: v === true }))
                              }
                              className="mt-0.5"
                            />
                            <div>
                              <span>Approver will be notified when a slot request is initiated</span>
                              <p className="text-[11px] text-muted-foreground font-normal">
                                Emails this facility&apos;s approval people automatically when somebody
                                submits a slot request.
                              </p>
                            </div>
                          </label>
                        )}
                        <div className="grid gap-1">
                          <Label className="text-xs">Approval people</Label>
                          <PeoplePicker
                            ariaLabel="Approval people"
                            placeholder="Search and pick the approval people…"
                            value={(editForm.approverUsernames as string[]) ?? []}
                            onChange={(v) => setEditForm((p) => ({ ...p, approverUsernames: v }))}
                          />
                        </div>
                        <div className="grid gap-1">
                          <Label className="text-xs">Dashboard viewers for this facility</Label>
                          <PeoplePicker
                            ariaLabel="Dashboard viewers for this facility"
                            placeholder="Search and pick people…"
                            value={(editForm.dashboardViewerUsernames as string[]) ?? []}
                            onChange={(v) => setEditForm((p) => ({ ...p, dashboardViewerUsernames: v }))}
                          />
                        </div>
                      </div>
                      <div className="rounded-md border p-3 bg-muted/20 grid gap-3">
                      <div className="text-sm font-semibold">Email notifications for this facility</div>
                      <p className="text-xs text-muted-foreground -mt-2">
                        The app admin decides who gets notified. Everyone receives one email per booking
                        — with the booking ID, facility, slot times in IST on the 24-hour clock,
                        description and AV status. When another slot joins the same booking, the same
                        notification is updated with the full slot list instead of sending a second mail.
                      </p>
                      <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                        <Checkbox checked={Boolean(editForm.notifyOnSlotBooked)} onCheckedChange={(v) => setEditForm((p) => ({ ...p, notifyOnSlotBooked: v }))} className="mt-0.5" />
                        <div>
                          <span>Notify when a slot is booked, edited or cancelled</span>
                          <p className="text-xs text-muted-foreground font-normal mt-0.5">
                            Every booking on this facility emails the notifiers below.
                          </p>
                        </div>
                      </label>
                      <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                        <Checkbox checked={Boolean(editForm.notifyOnAvChange)} onCheckedChange={(v) => setEditForm((p) => ({ ...p, notifyOnAvChange: v }))} className="mt-0.5" />
                        <div>
                          <span>Notify when AV support is added, edited or removed on a booking</span>
                          <p className="text-xs text-muted-foreground font-normal mt-0.5">
                            AV-technician request changes on any booking of this facility.
                          </p>
                        </div>
                      </label>
                      <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                        <Checkbox checked={Boolean(editForm.notifyBookingUser)} onCheckedChange={(v) => setEditForm((p) => ({ ...p, notifyBookingUser: v === true }))} className="mt-0.5" />
                        <div>
                          <span>Email the person who made the booking</span>
                          <p className="text-xs text-muted-foreground font-normal mt-0.5">
                            Whoever books this facility gets their own copy automatically whenever
                            their booking is created, edited or cancelled.
                          </p>
                        </div>
                      </label>
                      <label className="flex items-start gap-2.5 text-sm font-medium cursor-pointer">
                        <Checkbox checked={Boolean(editForm.notifyForUser)} onCheckedChange={(v) => setEditForm((p) => ({ ...p, notifyForUser: v === true }))} className="mt-0.5" />
                        <div>
                          <span>Email the person a booking is made on behalf of</span>
                          <p className="text-xs text-muted-foreground font-normal mt-0.5">
                            When a POC or app admin blocks a slot for someone else, that person
                            receives the notification as well.
                          </p>
                        </div>
                      </label>
                      <div className="grid gap-1.5">
                        <Label>Notifier email addresses</Label>
                        <Textarea
                          rows={2}
                          placeholder="notifier1@iipe.ac.in, notifier2@iipe.ac.in"
                          value={String(editForm.notifyEmails ?? "")}
                          onChange={(e) => setEditForm((p) => ({ ...p, notifyEmails: e.target.value }))}
                        />
                        <p className="text-xs text-muted-foreground">
                          Comma or line separated. Notifications are sent only when at least one address is set.
                        </p>
                      </div>
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" onClick={() => saveEdit(f)}>Save changes</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>Cancel</Button>
                      </div>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => (editingId === f.id ? setEditingId(null) : startEdit(f))}>
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </Button>
                  <Button variant="outline" size="sm" className="text-red-600" onClick={() => patchFacility(f.id, { active: !f.active })}>
                    {f.active ? "Deactivate" : "Reactivate"}
                  </Button>
                  <Button variant="outline" size="sm" className="text-red-600" onClick={() => deleteFacility(f.id)}>
                    Delete
                  </Button>
                </div>
              </div>

              <PocManager scope="facility" scopeId={f.id} initialPocs={f.pocs} onError={setError} />
            </CardContent>
          </Card>
        );
      })}

      {building && building.facilities.length === 0 && (
        <Card>
          <CardContent className="p-6 text-sm text-muted-foreground">
            No facilities in this building yet — add the first one above.
          </CardContent>
        </Card>
      )}
    </div>
  );
}
