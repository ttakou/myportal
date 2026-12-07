"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import { grantAccess, revokeAccess, saveLifecycles, saveReminderRecipients, saveSettings, setRoleMfa, setRolePermission, updateAccess } from "../actions";
import { MATTER_TYPE_LABEL, OPEN_STAGES, STAGE_HINT, STAGE_LABEL, type Lifecycles } from "@/lib/legal/workflow";
import type { LegalCap, LegalLevel } from "@/lib/legal/access";

const field = "w-full rounded-md border bg-background px-2 py-1.5 text-sm";
const utcDate = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function GrantForm({ people, roles }: { people: { id: string; name: string; department: string | null }[]; roles: { key: string; name: string }[] }) {
  const router = useRouter();
  const [who, setWho] = useState<string | null>(null);
  const [role, setRole] = useState("");
  const [until, setUntil] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = () => {
    if (!who || !role) return setError("Choose a person and a role.");
    const person = people.find((p) => p.id === who)?.name ?? "this person";
    if (!window.confirm(`Give ${person} MyLegal access as ${roles.find((r) => r.key === role)?.name}? This is recorded in the audit trail.`)) return;
    setError(null);
    start(async () => {
      const res = await grantAccess({ profileId: who, roleKey: role, validUntil: until || null, note });
      if (!res.ok) setError(res.error ?? "Could not grant access.");
      else {
        setWho(null);
        setRole("");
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
          <SearchSelect value={who} options={people} getOptionValue={(p) => p.id} getOptionLabel={(p) => (p.department ? `${p.name} — ${p.department}` : p.name)} placeholder="Search a person…" className={field} onChange={setWho} />
        </div>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          MyLegal role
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

export interface GrantRowData {
  id: string;
  name: string;
  roleKey: string;
  roleName: string;
  validUntil: string | null;
  granted: string;
  note: string | null;
}

export function GrantRow({ g, roles }: { g: GrantRowData; roles: { key: string; name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState(g.roleKey);
  const [until, setUntil] = useState(g.validUntil ? g.validUntil.slice(0, 10) : "");
  const [note, setNote] = useState(g.note ?? "");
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
        <td className="py-2">{g.roleName}</td>
        <td className="py-2">{g.validUntil ? utcDate(g.validUntil) : "No end date"}</td>
        <td className="py-2 text-muted-foreground">{g.granted}{g.note ? ` · ${g.note}` : ""}</td>
        <td className="py-2 text-right">
          <span className="inline-flex items-start gap-2">
            <Button type="button" size="sm" variant="outline" aria-expanded={open} onClick={() => { setOpen((o) => !o); setError(null); }}>{open ? "Close" : "Edit"}</Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => {
                const why = window.prompt(`Remove ${g.name}'s MyLegal access — give the reason (recorded):`);
                if (why?.trim()) run(() => revokeAccess(g.id, why));
              }}
            >
              Remove
            </Button>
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
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  MyLegal role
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
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Reason for the change (required, recorded)
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={field} />
              </label>
              <div className="flex items-center gap-3">
                <Button type="button" size="sm" onClick={() => run(() => updateAccess(g.id, { roleKey: role, validUntil: until || null, note, reason }), () => { setOpen(false); setReason(""); })}>Save changes</Button>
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

const LEVEL_LABEL: Record<LegalLevel, string> = { all: "All", assigned: "Assigned", none: "None" };

export function PermissionSelect({ roleKey, cap, value, locked }: { roleKey: string; cap: LegalCap; value: LegalLevel; locked: boolean }) {
  const router = useRouter();
  const [v, setV] = useState<LegalLevel>(value);
  const [pending, start] = useTransition();
  return (
    <select
      aria-label={`${roleKey} ${cap}`}
      value={v}
      disabled={locked || pending}
      className={`rounded border px-1 py-0.5 text-xs ${v === "none" ? "text-muted-foreground" : "bg-green-50 font-semibold text-green-900"}`}
      onChange={(e) => {
        const next = e.target.value as LegalLevel;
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
      {(Object.keys(LEVEL_LABEL) as LegalLevel[]).map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
    </select>
  );
}

export function SettingsForm({ categories, courts, departments, reviewMonths, reminderDays }: { categories: string[]; courts: string[]; departments: string[]; reviewMonths: number; reminderDays: number[] }) {
  const router = useRouter();
  const [c, setC] = useState(categories.join("\n"));
  const [ct, setCt] = useState(courts.join("\n"));
  const [d, setD] = useState(departments.join("\n"));
  const [m, setM] = useState(String(reviewMonths));
  const [rd, setRd] = useState(reminderDays.join(", "));
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ta = "w-full rounded-md border bg-background px-2 py-1.5 text-sm";
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">Case categories (one per line)<textarea rows={8} value={c} onChange={(e) => setC(e.target.value)} className={ta} /></label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">Courts and tribunals (one per line)<textarea rows={8} value={ct} onChange={(e) => setCt(e.target.value)} className={ta} placeholder="e.g. Tribunal de Première Instance de Douala-Bonanjo" /></label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">Departments (one per line)<textarea rows={8} value={d} onChange={(e) => setD(e.target.value)} className={ta} /></label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Assessment review cycle (months)
        <input type="number" min={1} max={24} value={m} onChange={(e) => setM(e.target.value)} className={field} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Default reminder days before a deadline
        <input value={rd} onChange={(e) => setRd(e.target.value)} className={field} placeholder="30, 15, 7, 3, 1" />
      </label>
      <div className="flex items-end gap-3">
        <Button
          type="button"
          size="sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await saveSettings({ categories: c.split("\n"), courts: ct.split("\n"), departments: d.split("\n"), reviewMonths: Number(m), reminderDays: rd });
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
          if (!confirm(next ? "Require a second factor (authenticator app) for everyone holding this role? Their access pauses until they set it up." : "Stop requiring MFA for this role?")) return;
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

/** Lifecycle per kind of case: tick the stages that apply, rename them if needed. */
export function LifecycleEditor({ initial }: { initial: Lifecycles }) {
  const router = useRouter();
  const types = Object.keys(MATTER_TYPE_LABEL);
  const [cfg, setCfg] = useState<Lifecycles>(() =>
    Object.fromEntries(types.map((t) => [t, { stages: initial[t]?.stages?.length ? initial[t].stages : [...OPEN_STAGES], labels: { ...(initial[t]?.labels ?? {}) } }])),
  );
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toggle = (t: string, s: string) =>
    setCfg((c) => ({ ...c, [t]: { ...c[t], stages: c[t].stages.includes(s) ? c[t].stages.filter((x) => x !== s) : [...c[t].stages, s] } }));
  const rename = (t: string, s: string, v: string) => setCfg((c) => ({ ...c, [t]: { ...c[t], labels: { ...c[t].labels, [s]: v } } }));
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-xs">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th scope="col" className="py-1.5 font-medium">Stage</th>
              {types.map((t) => <th key={t} scope="col" className="py-1.5 font-medium">{MATTER_TYPE_LABEL[t]}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y">
            {OPEN_STAGES.map((s) => (
              <tr key={s} className="align-top">
                <th scope="row" className="py-1.5 pr-2 text-left font-medium">
                  {STAGE_LABEL[s]}
                  <span className="block font-normal text-muted-foreground">{STAGE_HINT[s]}</span>
                </th>
                {types.map((t) => {
                  const on = cfg[t].stages.includes(s);
                  return (
                    <td key={t} className="py-1.5 pr-2">
                      <label className="flex items-center gap-1.5">
                        <input type="checkbox" checked={on} disabled={s === "intake"} onChange={() => toggle(t, s)} aria-label={`${MATTER_TYPE_LABEL[t]}: ${STAGE_LABEL[s]}`} />
                        {on ? "used" : "skipped"}
                      </label>
                      {on && (
                        <input
                          value={cfg[t].labels[s] ?? ""}
                          onChange={(e) => rename(t, s, e.target.value)}
                          placeholder={STAGE_LABEL[s]}
                          aria-label={`Name of ${STAGE_LABEL[s]} for ${MATTER_TYPE_LABEL[t]}`}
                          className="mt-1 w-full rounded border bg-background px-1.5 py-0.5"
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3">
        <Button
          type="button"
          size="sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await saveLifecycles(cfg);
              setMsg(r.ok ? "Saved." : r.error ?? "Could not save.");
              if (r.ok) router.refresh();
            })
          }
        >
          Save lifecycles
        </Button>
        {msg && <span className="text-sm text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">Registration is always the first stage and closing is its own step. A case can only be moved to a stage of its lifecycle; cases already in a stage you remove stay there until moved.</p>
    </div>
  );
}

const RECIPIENTS: { key: string; label: string }[] = [
  { key: "officer", label: "Legal officer" },
  { key: "counsel", label: "External counsel on the case" },
  { key: "manager", label: "Legal Managers" },
];

/** Who is reminded how many days before a court date or deadline. */
export function ReminderMatrix({ days, initial }: { days: number[]; initial: Record<string, string[]> }) {
  const router = useRouter();
  const rows = [...new Set([...days, 0])].sort((a, b) => b - a);
  const [m, setM] = useState<Record<string, string[]>>(() => Object.fromEntries(rows.map((d) => [String(d), initial[String(d)] ?? ["officer"]])));
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const flip = (d: number, k: string) => setM((x) => ({ ...x, [String(d)]: x[String(d)].includes(k) ? x[String(d)].filter((y) => y !== k) : [...x[String(d)], k] }));
  return (
    <div className="space-y-3">
      <table className="w-full max-w-2xl text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="py-1.5 font-medium">Time before the date</th>
            <th scope="col" className="py-1.5 font-medium">Person responsible</th>
            {RECIPIENTS.map((r) => <th key={r.key} scope="col" className="py-1.5 font-medium">{r.label}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((d) => (
            <tr key={d}>
              <td className="py-1.5">{d === 0 ? "On the day" : `${d} day${d === 1 ? "" : "s"}`}</td>
              <td className="py-1.5 text-muted-foreground">always</td>
              {RECIPIENTS.map((r) => (
                <td key={r.key} className="py-1.5">
                  <input type="checkbox" checked={m[String(d)].includes(r.key)} onChange={() => flip(d, r.key)} aria-label={`${r.label}, ${d} days before`} />
                </td>
              ))}
            </tr>
          ))}
          <tr>
            <td className="py-1.5">Overdue (weekly)</td>
            <td className="py-1.5 text-muted-foreground" colSpan={4}>everyone above, while the date stays open</td>
          </tr>
        </tbody>
      </table>
      <div className="flex items-center gap-3">
        <Button
          type="button"
          size="sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await saveReminderRecipients(m);
              setMsg(r.ok ? "Saved." : r.error ?? "Could not save.");
              if (r.ok) router.refresh();
            })
          }
        >
          Save reminder rules
        </Button>
        {msg && <span className="text-sm text-muted-foreground">{msg}</span>}
      </div>
      <p className="text-xs text-muted-foreground">The days come from &ldquo;default reminder days&rdquo; above (each deadline can have its own). External counsel are the people with the External counsel role who are granted on the case; Legal Managers are those with approval authority who may see the case.</p>
    </div>
  );
}
