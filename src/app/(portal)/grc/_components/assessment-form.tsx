"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { DIMENSION_LABEL, DIMENSIONS, IMPACT, LIKELIHOOD, overallImpact, rating, RATING_LABEL, RATING_TONE } from "@/lib/grc/scoring";
import { saveAssessment, type AssessmentInput } from "../actions";
import { cn } from "@/lib/utils";

const field = "w-full rounded-md border bg-background px-2 py-1.5 text-sm disabled:opacity-70";

function Score({ l, i }: { l: number; i: number }) {
  const s = l * i;
  const r = rating(s);
  return <span className={cn("inline-block rounded-full px-2.5 py-1 text-sm font-semibold", RATING_TONE[r])}>{RATING_LABEL[r]} · {s}</span>;
}

function Pair({
  title,
  hint,
  value,
  onChange,
  disabled,
  optional,
}: {
  title: string;
  hint: string;
  value: [number, number] | null;
  onChange: (v: [number, number] | null) => void;
  disabled?: boolean;
  optional?: boolean;
}) {
  const [l, i] = value ?? [0, 0];
  return (
    <div className="rounded-lg border p-3">
      <p className="text-sm font-semibold">{title}</p>
      <p className="mb-2 text-xs text-muted-foreground">{hint}</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Likelihood
          <select disabled={disabled} value={l || ""} className={field} onChange={(e) => onChange(e.target.value ? [Number(e.target.value), i || 1] : optional ? null : [1, i || 1])}>
            {optional && <option value="">Not set</option>}
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} · {LIKELIHOOD[n]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Impact
          <select disabled={disabled} value={i || ""} className={field} onChange={(e) => onChange(e.target.value ? [l || 1, Number(e.target.value)] : optional ? null : [l || 1, 1])}>
            {optional && <option value="">Not set</option>}
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} · {IMPACT[n]}</option>)}
          </select>
        </label>
      </div>
      <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
        {value ? <Score l={value[0]} i={value[1]} /> : <span>Not set</span>}
        <span>likelihood × impact</span>
      </div>
    </div>
  );
}

export function AssessmentForm({
  riskId,
  initial,
  disabled,
  version,
}: {
  riskId: string;
  initial: AssessmentInput;
  disabled: boolean;
  version: string;
}) {
  const router = useRouter();
  const [v, setV] = useState<AssessmentInput>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const worst = overallImpact(v.impacts as Record<string, number>);
  const upd = (p: Partial<AssessmentInput>) => {
    setSaved(false);
    setV((x) => ({ ...x, ...p }));
  };

  const save = () => {
    setError(null);
    start(async () => {
      const res = await saveAssessment(riskId, v);
      if (!res.ok) setError(res.error ?? "Could not save.");
      else {
        setSaved(true);
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{version}</p>
      <div className="grid gap-3 md:grid-cols-3">
        <Pair title="Inherent" hint="Before any control" value={v.inherent} onChange={(x) => x && upd({ inherent: x })} disabled={disabled || pending} />
        <Pair title="Residual" hint="With the controls in place today" value={v.residual} onChange={(x) => x && upd({ residual: x })} disabled={disabled || pending} />
        <Pair title="Target" hint="After the planned treatment" value={v.target} onChange={(x) => upd({ target: x })} disabled={disabled || pending} optional />
      </div>
      <div className="rounded-lg border p-3">
        <p className="text-sm font-semibold">Residual impact by dimension</p>
        <p className="mb-2 text-xs text-muted-foreground">
          The impact to use is the highest that applies{worst ? ` — here ${worst} · ${IMPACT[worst]}` : ""}.
        </p>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
          {DIMENSIONS.map((d) => (
            <label key={d} className="flex flex-col gap-1 text-xs text-muted-foreground">
              {DIMENSION_LABEL[d]}
              <select
                disabled={disabled || pending}
                value={v.impacts[d] ?? ""}
                className={field}
                onChange={(e) => upd({ impacts: { ...v.impacts, [d]: e.target.value ? Number(e.target.value) : null } })}
              >
                <option value="">n/a</option>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} · {IMPACT[n]}</option>)}
              </select>
            </label>
          ))}
        </div>
      </div>
      <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
        Rationale (required)
        <textarea
          rows={3}
          disabled={disabled || pending}
          value={v.rationale}
          onChange={(e) => upd({ rationale: e.target.value })}
          className="w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70"
        />
      </label>
      {!disabled && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={save} disabled={pending}>Save assessment</Button>
          {saved && <span className="text-sm text-green-800">Saved as draft.</span>}
          {error && <span className="text-sm text-destructive">{error}</span>}
        </div>
      )}
    </div>
  );
}
