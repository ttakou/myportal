"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import { createRisk, updateRisk, type RiskInput } from "../actions";
import { TREATMENT_LABEL, type Treatment } from "@/lib/grc/workflow";

const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";

export function RiskForm({
  riskId,
  initial,
  people,
  departments,
  categories,
  disabled,
}: {
  riskId?: string;
  initial: RiskInput;
  people: { id: string; name: string; department: string | null }[];
  departments: string[];
  categories: readonly (readonly [string, string])[];
  disabled?: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState<RiskInput>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const set = (k: keyof RiskInput) => (e: { target: { value: string } }) => {
    setSaved(false);
    setV((x) => ({ ...x, [k]: e.target.value }));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    start(async () => {
      if (riskId) {
        const res = await updateRisk(riskId, v);
        if (!res.ok) setError(res.error ?? "Could not save.");
        else {
          setSaved(true);
          router.refresh();
        }
      } else {
        const res = await createRisk(v);
        if (!res.ok || !res.id) setError(res.error ?? "Could not create the risk.");
        else router.push(`/grc/risks/${res.id}`);
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={disabled || pending} className="grid gap-4 md:grid-cols-2">
        <label className={`${label} md:col-span-2`}>
          Title *
          <input required minLength={3} maxLength={200} value={v.title} onChange={set("title")} className={field} />
        </label>
        <label className={label}>
          Department *
          <select required value={v.department} onChange={set("department")} className={field}>
            <option value="">Choose…</option>
            {departments.map((d) => <option key={d}>{d}</option>)}
          </select>
        </label>
        <label className={label}>
          Category *
          <select required value={v.category} onChange={set("category")} className={field}>
            <option value="">Choose…</option>
            {categories.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <div className={label}>
          <span id="owner-label">Risk owner *</span>
          <SearchSelect
            value={v.ownerId || null}
            options={people}
            getOptionValue={(p) => p.id}
            getOptionLabel={(p) => (p.department ? `${p.name} — ${p.department}` : p.name)}
            placeholder="Search a person…"
            disabled={disabled || pending}
            className={field}
            onChange={(id) => {
              setSaved(false);
              setV((x) => ({ ...x, ownerId: id ?? "" }));
            }}
          />
        </div>
        <label className={label}>
          Objective affected
          <input value={v.objective ?? ""} onChange={set("objective")} className={field} />
        </label>
        <label className={`${label} md:col-span-2`}>
          Cause *
          <textarea required rows={2} value={v.cause} onChange={set("cause")} className={field} />
        </label>
        <label className={`${label} md:col-span-2`}>
          Event (what could happen) *
          <textarea required rows={2} value={v.event} onChange={set("event")} className={field} />
        </label>
        <label className={`${label} md:col-span-2`}>
          Consequence *
          <textarea required rows={2} value={v.consequence} onChange={set("consequence")} className={field} />
        </label>
        <label className={label}>
          Treatment
          <select value={v.treatment ?? ""} onChange={set("treatment")} className={field}>
            <option value="">Not decided yet</option>
            {(Object.keys(TREATMENT_LABEL) as Treatment[]).map((t) => <option key={t} value={t}>{TREATMENT_LABEL[t]}</option>)}
          </select>
        </label>
        <label className={label}>
          Treatment due date {v.treatment && v.treatment !== "avoid" ? "*" : ""}
          <input type="date" value={v.treatmentDue ?? ""} onChange={set("treatmentDue")} className={field} />
        </label>
        <label className={`${label} md:col-span-2`}>
          Treatment plan
          <textarea rows={2} value={v.treatmentPlan ?? ""} onChange={set("treatmentPlan")} className={field} />
        </label>
      </fieldset>
      {!disabled && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending}>{riskId ? "Save details" : "Create risk"}</Button>
          {saved && <span className="text-sm text-green-800">Saved.</span>}
          {error && <span className="text-sm text-destructive">{error}</span>}
        </div>
      )}
    </form>
  );
}
