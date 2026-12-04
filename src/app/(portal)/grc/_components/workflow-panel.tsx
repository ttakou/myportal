"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ACTION_LABEL, type ActionCheck, type RiskAction } from "@/lib/grc/workflow";
import { riskStep } from "../actions";

const NEEDS_NOTE: RiskAction[] = ["return", "close"];

/** The next steps for this risk: allowed ones as buttons, the others greyed with the reason. */
export function WorkflowPanel({ riskId, checks }: { riskId: string; checks: ActionCheck[] }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!checks.length) return <p className="text-sm text-muted-foreground">No further step from this status.</p>;

  const go = (action: RiskAction) => {
    if (NEEDS_NOTE.includes(action) && !note.trim()) {
      setError(action === "close" ? "Give the reason for closing in the comment." : "Say what needs changing in the comment.");
      return;
    }
    if (!window.confirm(`${ACTION_LABEL[action]}? This is recorded in the audit trail.`)) return;
    setError(null);
    start(async () => {
      const res = await riskStep(riskId, action, note);
      if (!res.ok) setError(res.error ?? "Could not complete this step.");
      else {
        setNote("");
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-3">
      <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
        Comment (recorded with the step; required to return or close)
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-md border bg-background px-3 py-2 text-sm" />
      </label>
      <div className="flex flex-wrap gap-2">
        {checks.map((c) => (
          <Button
            key={c.action}
            type="button"
            variant={c.action === "return" || c.action === "close" || c.action === "archive" ? "outline" : "default"}
            disabled={!c.allowed || pending}
            title={c.reason}
            onClick={() => go(c.action)}
          >
            {ACTION_LABEL[c.action]}
          </Button>
        ))}
      </div>
      <ul className="space-y-0.5 text-xs text-muted-foreground">
        {checks.filter((c) => !c.allowed).map((c) => (
          <li key={c.action}>{ACTION_LABEL[c.action]}: {c.reason}</li>
        ))}
      </ul>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
