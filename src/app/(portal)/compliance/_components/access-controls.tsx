"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import { grantAccess, revokeAccess, saveSettings, setRoleMfa, setRolePermission, updateAccess } from "../actions";
import type { CmpCap, CmpLevel } from "@/lib/compliance/access";

const field = "w-full rounded-md border bg-background px-2 py-1.5 text-sm";
const utcDate = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function DeptPicker({ all, value, onChange }: { all: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
      <legend className="mb-1 text-xs font-medium text-muted-foreground">Departments covered (for “Assigned” levels)</legend>
      {all.map((d) => (
        <label key={d} className="flex items-center gap-1">
          <input type="checkbox" checked={value.includes(d)} onChange={(e) => onChange(e.target.checked ? [...value, d] : value.filter((x) => x !== d))} />
          {d}
        </label>
      ))}
    </fieldset>
  );
}

export function GrantForm({ people, roles, departments }: { people: { id: string; name: string; department: string | null }[]; roles: { key: string; name: string }[]; departments: string[] }) {
  const router = useRouter();
  const [who, setWho] = useState<string | null>(null);
  const [role, setRole] = useState("");
  const [until, setUntil] = useState("");
  const [note, setNote] = useState("");
  const [depts, setDepts] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = () => {
    if (!who || !role) return setError("Choose a person and a role.");
    const person = people.find((p) => p.id === who)?.name ?? "this person";
    if (!window.confirm(`Give ${person} MyCompliance access as ${roles.find((r) => r.key === role)?.name}? This is recorded in the audit trail.`)) return;
    setError(null);
    start(async () => {
      const res = await grantAccess({ profileId: who, roleKey: role, validUntil: until || null, note, departments: depts });
      if (!res.ok) setError(res.error ?? "Could not grant access.");
      else {
        setWho(null);
        setRole("");
        setUntil("");
        setNote("");
        setDepts([]);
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
          <SearchSelect value={who} options={people} getOptionValue={(p) => p.id} getOptionLabel={(p) => (p.department ? `${p.name} — ${p.department}` : p.name)} placeholder="Search a person…" className={field} onChange={setWho} />
        </div>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          MyCompliance role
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
      <DeptPicker all={departments} value={depts} onChange={setDepts} />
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

export interface GrantRowData { id: string; name: string; roleKey: string; roleName: string; departments: string[]; validUntil: string | null; granted: string; note: string | null }

export function GrantRow({ g, roles, departments }: { g: GrantRowData; roles: { key: string; name: string }[]; departments: string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState(g.roleKey);
  const [until, setUntil] = useState(g.validUntil ? g.validUntil.slice(0, 10) : "");
  const [note, setNote] = useState(g.note ?? "");
  const [depts, setDepts] = useState<string[]>(g.departments);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) => {
    setError(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Could not save.");
      else {
        after?.();
        router.refresh();
      }
    });
  };
  return (
    <>
      <tr>
        <td className="py-2 font-medium">{g.name}</td>
        <td className="py-2">{g.roleName}{g.departments.length ? <span className="block text-xs text-muted-foreground">{g.departments.join(", ")}</span> : null}</td>
        <td className="py-2">{g.validUntil ? utcDate(g.validUntil) : "No end date"}</td>
        <td className="py-2 text-muted-foreground">{g.granted}{g.note ? ` · ${g.note}` : ""}</td>
        <td className="py-2 text-right">
          <span className="inline-flex items-start gap-2">
            <Button type="button" size="sm" variant="outline" aria-expanded={open} onClick={() => { setOpen((o) => !o); setError(null); }}>{open ? "Close" : "Edit"}</Button>
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => { const why = window.prompt(`Remove ${g.name}'s MyCompliance access — give the reason (recorded):`); if (why?.trim()) run(() => revokeAccess(g.id, why)); }}>Remove</Button>
          </span>
          {!open && error && <span className="block text-xs text-destructive">{error}</span>}
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5} className="pb-4">
            <fieldset disabled={pending} className="space-y-3 rounded-lg border bg-muted/30 p-3">
              <legend className="px-1 text-sm font-semibold">Change {g.name}&apos;s access</legend>
              <div className="grid gap-3 md:grid-cols-3">
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">Role<select value={role} onChange={(e) => setRole(e.target.value)} className={field}>{roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</select></label>
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">Valid until (empty = no end date)<input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={field} /></label>
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">Note<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={field} /></label>
              </div>
              <DeptPicker all={[...new Set([...departments, ...g.departments])]} value={depts} onChange={setDepts} />
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">Reason for the change (required, recorded)<input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={field} /></label>
              <div className="flex items-center gap-3">
                <Button type="button" size="sm" onClick={() => run(() => updateAccess(g.id, { roleKey: role, validUntil: until || null, note, departments: depts, reason }), () => { setOpen(false); setReason(""); })}>Save changes</Button>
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

const LEVEL_LABEL: Record<CmpLevel, string> = { all: "All", assigned: "Assigned", none: "None" };

export function PermissionSelect({ roleKey, cap, value, locked }: { roleKey: string; cap: CmpCap; value: CmpLevel; locked: boolean }) {
  const router = useRouter();
  const [v, setV] = useState<CmpLevel>(value);
  const [pending, start] = useTransition();
  return (
    <select
      aria-label={`${roleKey} ${cap}`}
      value={v}
      disabled={locked || pending}
      className={`rounded border px-1 py-0.5 text-xs ${v === "none" ? "text-muted-foreground" : "bg-green-50 font-semibold text-green-900"}`}
      onChange={(e) => {
        const next = e.target.value as CmpLevel;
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
      {(Object.keys(LEVEL_LABEL) as CmpLevel[]).map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
    </select>
  );
}

export function MfaToggle({ roleKey, value, locked }: { roleKey: string; value: boolean; locked: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(value);
  const [pending, start] = useTransition();
  return (
    <label className="inline-flex items-center gap-1 text-xs">
      <input
        type="checkbox"
        checked={v}
        disabled={locked || pending}
        aria-label={`${roleKey} requires MFA`}
        onChange={(e) => {
          const next = e.target.checked;
          if (!confirm(next ? "Require a second factor (authenticator app) for everyone holding this role?" : "Stop requiring MFA for this role?")) return;
          setV(next);
          start(async () => {
            const r = await setRoleMfa(roleKey, next);
            if (!r.ok) {
              setV(!next);
              window.alert(r.error ?? "Could not change it.");
            } else router.refresh();
          });
        }}
      />
      MFA
    </label>
  );
}

export function SettingsForm({ initial }: { initial: { departments: string[]; categories: string[]; entities: string[]; assets: string[]; reminderDays: number[]; dueSoonDays: number; horizonMonths: number; autoExceptionAfterDays: number; autoExceptionSeverities: string[] } }) {
  const router = useRouter();
  const [v, setV] = useState({
    departments: initial.departments.join("\n"),
    categories: initial.categories.join("\n"),
    entities: initial.entities.join("\n"),
    assets: initial.assets.join("\n"),
    reminderDays: initial.reminderDays.join(", "),
    dueSoonDays: String(initial.dueSoonDays),
    horizonMonths: String(initial.horizonMonths),
    autoDays: String(initial.autoExceptionAfterDays),
  });
  const [autoSev, setAutoSev] = useState<string[]>(initial.autoExceptionSeverities);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ta = "w-full rounded-md border bg-background px-2 py-1.5 text-sm";
  const area = (k: keyof typeof v, l: string) => (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">{l}<textarea rows={7} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} className={ta} /></label>
  );
  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-4">
        {area("departments", "Departments (one per line)")}
        {area("categories", "Obligation categories")}
        {area("entities", "Entities")}
        {area("assets", "Assets / sites")}
      </div>
      <div className="grid gap-3 md:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">Reminder days before a deadline<input value={v.reminderDays} onChange={(e) => setV({ ...v, reminderDays: e.target.value })} className={field} /></label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">“Due soon” window (days)<input type="number" min={1} max={180} value={v.dueSoonDays} onChange={(e) => setV({ ...v, dueSoonDays: e.target.value })} className={field} /></label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">Planning horizon (months of activities generated)<input type="number" min={1} max={36} value={v.horizonMonths} onChange={(e) => setV({ ...v, horizonMonths: e.target.value })} className={field} /></label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">Missed deadline becomes a non-compliance after (days)<input type="number" min={0} max={365} value={v.autoDays} onChange={(e) => setV({ ...v, autoDays: e.target.value })} className={field} /></label>
        <fieldset className="flex flex-col gap-1 text-xs text-muted-foreground">
          <legend>…for obligations of severity</legend>
          <span className="flex flex-wrap gap-2">{["low", "medium", "high", "critical"].map((s) => <label key={s} className="flex items-center gap-1"><input type="checkbox" checked={autoSev.includes(s)} onChange={(e) => setAutoSev(e.target.checked ? [...autoSev, s] : autoSev.filter((x) => x !== s))} />{s}</label>)}</span>
        </fieldset>
        <div className="flex items-end gap-3">
          <Button
            type="button"
            size="sm"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const lines = (s: string) => s.split("\n");
                const r = await saveSettings({ departments: lines(v.departments), categories: lines(v.categories), entities: lines(v.entities), assets: lines(v.assets), reminderDays: v.reminderDays, dueSoonDays: Number(v.dueSoonDays), horizonMonths: Number(v.horizonMonths), autoExceptionAfterDays: Number(v.autoDays), autoExceptionSeverities: autoSev });
                setMsg(r.ok ? "Saved." : r.error ?? "Could not save.");
                if (r.ok) router.refresh();
              })
            }
          >
            Save settings
          </Button>
          {msg && <span className="text-sm text-muted-foreground">{msg}</span>}
        </div>
      </div>
    </div>
  );
}
