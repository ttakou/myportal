"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import { grantAccess, revokeAccess, saveSettings, setRolePermission, updateAccess } from "../actions";
import type { GrcCap, GrcLevel } from "@/lib/grc/access";

const field = "w-full rounded-md border bg-background px-2 py-1.5 text-sm";

export function GrantForm({
  people,
  roles,
  departments,
}: {
  people: { id: string; name: string; department: string | null }[];
  roles: { key: string; name: string }[];
  departments: string[];
}) {
  const router = useRouter();
  const [who, setWho] = useState<string | null>(null);
  const [role, setRole] = useState("");
  const [depts, setDepts] = useState<string[]>([]);
  const [until, setUntil] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () => {
    if (!who || !role) {
      setError("Choose a person and a role.");
      return;
    }
    const person = people.find((p) => p.id === who)?.name ?? "this person";
    if (!window.confirm(`Give ${person} MyGRC access as ${roles.find((r) => r.key === role)?.name}? This is recorded in the audit trail.`)) return;
    setError(null);
    start(async () => {
      const res = await grantAccess({ profileId: who, roleKey: role, departments: depts.length ? depts : null, validUntil: until || null, note });
      if (!res.ok) setError(res.error ?? "Could not grant access.");
      else {
        setWho(null);
        setRole("");
        setDepts([]);
        setUntil("");
        setNote("");
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <p className="text-sm font-semibold">Grant access</p>
      <div className="grid gap-3 md:grid-cols-4">
        <div className="flex flex-col gap-1 text-xs text-muted-foreground md:col-span-2">
          Person
          <SearchSelect
            value={who}
            options={people}
            getOptionValue={(p) => p.id}
            getOptionLabel={(p) => (p.department ? `${p.name} — ${p.department}` : p.name)}
            placeholder="Search a person…"
            className={field}
            onChange={setWho}
          />
        </div>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          MyGRC role
          <select value={role} onChange={(e) => setRole(e.target.value)} className={field}>
            <option value="">Choose…</option>
            {roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Valid until (empty = no end date)
          <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={field} />
        </label>
      </div>
      <fieldset className="text-xs text-muted-foreground">
        <legend className="mb-1">Departments for “department-scoped” rights (none ticked = all departments)</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {departments.map((d) => (
            <label key={d} className="flex items-center gap-1.5 text-sm text-foreground">
              <input type="checkbox" checked={depts.includes(d)} onChange={(e) => setDepts((x) => (e.target.checked ? [...x, d] : x.filter((y) => y !== d)))} />
              {d}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Note (why this access)
        <input value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" disabled={pending} onClick={submit}>Grant access</Button>
        {error && <span className="text-sm text-destructive">{error}</span>}
      </div>
    </div>
  );
}

export function RevokeButton({ grantId, name }: { grantId: string; name: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() => {
          const why = window.prompt(`Remove ${name}'s MyGRC access — give the reason (recorded):`);
          if (!why?.trim()) return;
          setError(null);
          start(async () => {
            const res = await revokeAccess(grantId, why);
            if (!res.ok) setError(res.error ?? "Could not remove access.");
            else router.refresh();
          });
        }}
      >
        Remove
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}

const LEVEL_LABEL: Record<GrcLevel, string> = { all: "All", scoped: "Department", own: "Own records", none: "None" };

export function PermissionSelect({ roleKey, cap, value, locked }: { roleKey: string; cap: GrcCap; value: GrcLevel; locked: boolean }) {
  const router = useRouter();
  const [v, setV] = useState<GrcLevel>(value);
  const [pending, start] = useTransition();
  return (
    <select
      aria-label={`${roleKey} ${cap}`}
      value={v}
      disabled={locked || pending}
      className={`rounded border px-1 py-0.5 text-xs ${v === "none" ? "text-muted-foreground" : "bg-green-50 font-semibold text-green-900"}`}
      onChange={(e) => {
        const next = e.target.value as GrcLevel;
        const before = v;
        setV(next);
        start(async () => {
          const res = await setRolePermission(roleKey, cap, next);
          if (!res.ok) {
            setV(before);
            window.alert(res.error ?? "Could not change it.");
          } else router.refresh();
        });
      }}
    >
      {(Object.keys(LEVEL_LABEL) as GrcLevel[]).map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
    </select>
  );
}

export function SettingsForm({ appetite, reviewMonths, departments }: { appetite: number; reviewMonths: number; departments: string[] }) {
  const router = useRouter();
  const [a, setA] = useState(String(appetite));
  const [m, setM] = useState(String(reviewMonths));
  const [d, setD] = useState(departments.join("\n"));
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Risk appetite: residual score at or above
        <input type="number" min={1} max={25} value={a} onChange={(e) => setA(e.target.value)} className={field} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Review cycle (months)
        <input type="number" min={1} max={24} value={m} onChange={(e) => setM(e.target.value)} className={field} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground md:row-span-2">
        Departments (one per line)
        <textarea rows={6} value={d} onChange={(e) => setD(e.target.value)} className={field} />
      </label>
      <div className="flex items-center gap-3 md:col-span-2">
        <Button
          type="button"
          size="sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await saveSettings({ appetite: Number(a), reviewMonths: Number(m), departments: d.split("\n") });
              setMsg(res.ok ? "Saved." : res.error ?? "Could not save.");
              if (res.ok) router.refresh();
            })
          }
        >
          Save settings
        </Button>
        {msg && <span className="text-sm text-muted-foreground">{msg}</span>}
      </div>
    </div>
  );
}

export interface GrantRowData {
  id: string;
  name: string;
  roleKey: string;
  roleName: string;
  departments: string[] | null;
  validUntil: string | null;
  granted: string;
  note: string | null;
}

/** One person on the access list: Edit opens the grant's role, departments, end date and note below the row. */
export function GrantRow({ g, roles, departments }: { g: GrantRowData; roles: { key: string; name: string }[]; departments: string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState(g.roleKey);
  const [depts, setDepts] = useState<string[]>(g.departments ?? []);
  const [until, setUntil] = useState(g.validUntil ? g.validUntil.slice(0, 10) : "");
  const [note, setNote] = useState(g.note ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const allDepts = [...new Set([...departments, ...(g.departments ?? [])])];

  const save = () => {
    if (!reason.trim()) {
      setError("Give the reason for the change (recorded in the audit trail).");
      return;
    }
    setError(null);
    start(async () => {
      const res = await updateAccess(g.id, { roleKey: role, departments: depts.length ? depts : null, validUntil: until || null, note, reason });
      if (!res.ok) setError(res.error ?? "Could not save.");
      else {
        setOpen(false);
        setReason("");
        router.refresh();
      }
    });
  };

  return (
    <>
      <tr>
        <td className="py-2 font-medium">{g.name}</td>
        <td className="py-2">{g.roleName}</td>
        <td className="py-2">{g.departments?.join(", ") ?? "All"}</td>
        <td className="py-2">{g.validUntil ? new Date(g.validUntil).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "No end date"}</td>
        <td className="py-2 text-muted-foreground">{g.granted}{g.note ? ` · ${g.note}` : ""}</td>
        <td className="py-2 text-right">
          <span className="inline-flex items-start gap-2">
            <Button type="button" size="sm" variant="outline" aria-expanded={open} onClick={() => { setOpen((o) => !o); setError(null); }}>
              {open ? "Close" : "Edit"}
            </Button>
            <RevokeButton grantId={g.id} name={g.name} />
          </span>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={6} className="pb-4">
            <fieldset disabled={pending} className="space-y-3 rounded-lg border bg-muted/30 p-3">
              <legend className="px-1 text-sm font-semibold">Change {g.name}&apos;s access</legend>
              <div className="grid gap-3 md:grid-cols-3">
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  MyGRC role
                  <select value={role} onChange={(e) => setRole(e.target.value)} className={field}>
                    {roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  Valid until (empty = no end date)
                  <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={field} />
                </label>
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  Note (why this access)
                  <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={field} />
                </label>
              </div>
              <fieldset className="text-xs text-muted-foreground">
                <legend className="mb-1">Departments for “department-scoped” rights (none ticked = all departments)</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {allDepts.map((d) => (
                    <label key={d} className="flex items-center gap-1.5 text-sm text-foreground">
                      <input type="checkbox" checked={depts.includes(d)} onChange={(e) => setDepts((x) => (e.target.checked ? [...x, d] : x.filter((y) => y !== d)))} />
                      {d}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Reason for the change (required, recorded)
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={field} />
              </label>
              <div className="flex items-center gap-3">
                <Button type="button" size="sm" onClick={save}>Save changes</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
                {error && <span role="alert" className="text-sm text-destructive">{error}</span>}
              </div>
            </fieldset>
          </td>
        </tr>
      )}
    </>
  );
}
