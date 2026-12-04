import Link from "next/link";
import { notFound } from "next/navigation";
import { can, grcLog, requireGrcCap } from "@/lib/grc/access";
import { getAction, getActionHistory } from "@/lib/grc/actions-data";
import { listPeople } from "@/lib/grc/data";
import { ACTION_STATUS_LABEL, actionSteps, daysLate } from "@/lib/grc/actions";
import { Card, fmtDate, fmtDateTime } from "../../_components/bits";
import { ActionStepPanel, ExtensionDecision, ExtensionRequest, ProgressForm } from "../../_components/action-forms";

const KIND: Record<string, string> = { progress: "Progress", started: "Started", submitted: "Submitted for verification", returned: "Returned for rework", closed: "Verified and closed", reopened: "Reopened" };

export default async function ActionRecord({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireGrcCap(`/grc/actions/${id}`, "actions.view");
  const a = await getAction(id);
  if (!a) notFound();
  await grcLog("view", "grc_actions", a.id, a.ref, "Opened the action");
  const [people, history] = await Promise.all([listPeople(), getActionHistory(a.id)]);
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const today = new Date().toISOString().slice(0, 10);
  const late = daysLate(a, today);
  const checks = actionSteps({ status: a.status, actorId: access.userId, ownerId: a.owner_id, verifierId: a.verifier_id, canEdit: can(access, "actions.edit", a.department, null) });
  const owner = a.owner_id === access.userId;
  const canDecide = can(access, "actions.extend", a.department, null);
  const pending = a.extensions.find((e) => e.status === "pending");

  return (
    <div className="space-y-4">
      <Link href="/grc/actions" className="text-sm text-muted-foreground hover:underline">← Actions</Link>
      <header className="rounded-lg border bg-card p-4">
        <p className="text-xs text-muted-foreground">
          {a.ref} · {a.department}
          {a.source && <> · from <Link href={a.source.href} className="underline">{a.source.kind === "risk" ? "risk" : a.source.kind === "finding" ? "finding" : "deficiency"} {a.source.ref}</Link></>}
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{a.title}</h1>
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span>Owner: <strong className="text-foreground">{nameOf.get(a.owner_id) ?? "—"}</strong></span>
          <span>Verifier: <strong className="text-foreground">{nameOf.get(a.verifier_id) ?? "—"}</strong></span>
          <span>Due {fmtDate(a.current_due)}{a.current_due !== a.original_due ? ` (originally ${fmtDate(a.original_due)})` : ""}</span>
          <span>Last update: {fmtDateTime(a.updated_at)}</span>
        </p>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-full border px-2 py-0.5 text-xs">{ACTION_STATUS_LABEL[a.status]}</span>
          <span className="text-xs text-muted-foreground">{a.progress}% done</span>
          {late > 0 && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-900">Overdue by {late} day{late === 1 ? "" : "s"}</span>}
        </p>
        {a.description && <p className="mt-2 text-sm">{a.description}</p>}
        <p className="mt-2 text-sm"><span className="text-muted-foreground">Evidence expected:</span> {a.expected_evidence}</p>
      </header>

      {checks.length > 0 && <Card title="Next step"><ActionStepPanel id={a.id} checks={checks} /></Card>}

      {owner && !["closed", "submitted"].includes(a.status) && (
        <Card title="Progress"><ProgressForm id={a.id} current={a.progress} /></Card>
      )}

      <Card title="Due date and extensions">
        <ul className="mb-3 divide-y text-sm">
          {a.extensions.map((e) => (
            <li key={e.id} className="py-2">
              {fmtDate(e.from_due)} → {fmtDate(e.requested_due)} · <strong>{e.status}</strong> · asked by {nameOf.get(e.requested_by) ?? "—"}: {e.reason}
              {e.decided_by && <span className="block text-xs text-muted-foreground">Decided by {nameOf.get(e.decided_by) ?? "—"} {fmtDate(e.decided_at)}{e.decision_note ? `: ${e.decision_note}` : ""}</span>}
              {e.status === "pending" && canDecide && e.requested_by !== access.userId && <ExtensionDecision actionId={a.id} extensionId={e.id} />}
            </li>
          ))}
          {a.extensions.length === 0 && <li className="py-1 text-muted-foreground">No extension requested. Original due date: {fmtDate(a.original_due)}.</li>}
        </ul>
        {owner && a.status !== "closed" && !pending && <ExtensionRequest id={a.id} currentDue={a.current_due} />}
      </Card>

      <Card title="Updates">
        <ol className="space-y-2 text-sm">
          {a.updates.map((u) => (
            <li key={u.id} className="border-b pb-2 last:border-0">
              <span className="text-xs text-muted-foreground">{fmtDateTime(u.created_at)} · {nameOf.get(u.created_by) ?? "—"} · {KIND[u.kind] ?? u.kind}{u.progress != null ? ` · ${u.progress}%` : ""}</span>
              <span className="block">{u.note}</span>
              {u.evidence_note && <span className="block text-xs">Evidence: {u.evidence_note}</span>}
            </li>
          ))}
          {a.updates.length === 0 && <li className="text-muted-foreground">No updates yet.</li>}
        </ol>
      </Card>

      <Card title="History">
        <ol className="space-y-1.5 text-xs">
          {history.map((h, i) => (
            <li key={i} className="flex flex-wrap gap-x-3">
              <span className="w-36 shrink-0 text-muted-foreground">{fmtDateTime(h.at)}</span>
              <span className="w-36 shrink-0 font-medium">{h.actor}</span>
              <span className="min-w-0 flex-1 break-words text-muted-foreground">
                {h.detail ?? `${h.event} ${h.entity.replace("grc_", "").replace(/_/g, " ")}${h.after ? `: ${Object.keys(h.after).filter((k) => !["updated_at", "tenant_id", "id"].includes(k)).slice(0, 5).join(", ")}` : ""}`}
              </span>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
