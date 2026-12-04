import Link from "next/link";
import { notFound } from "next/navigation";
import { can, grcLog, level, requireGrcCap } from "@/lib/grc/access";
import { getControl, getControlHistory, type ControlTest } from "@/lib/grc/controls-data";
import { getSettings, listPeople, listRisks, type HistoryEntry } from "@/lib/grc/data";
import { FREQUENCY_LABEL, METHOD_LABEL, overallResult, SEVERITY_LABEL, SOURCE_LABEL, type TestSource } from "@/lib/grc/controls";
import { STATUS_LABEL, type RiskStatus } from "@/lib/grc/workflow";
import {
  ControlForm,
  DeficiencyActions,
  DeficiencyForm,
  LinkRiskToControl,
  RetireControlButton,
  TestForm,
  TestRowActions,
  UnlinkButton,
} from "../../_components/control-forms";
import { Card, fmtDate, fmtDateTime, ResultBadge } from "../../_components/bits";

const ENTITY: Record<string, string> = { grc_controls: "Control", grc_control_tests: "Test", grc_deficiencies: "Deficiency", grc_risk_controls: "Risk link" };
const HIDDEN = new Set(["id", "tenant_id", "control_id", "updated_at", "created_at"]);

function describe(h: HistoryEntry): string {
  if (h.event === "workflow" || h.event === "view") return h.detail ?? h.event;
  const what = ENTITY[h.entity] ?? h.entity;
  if (h.event === "create") return `${what} created`;
  if (h.event === "delete") return `${what} removed`;
  const keys = Object.keys(h.after ?? {}).filter((k) => !HIDDEN.has(k));
  return `${what}: ${keys.slice(0, 6).map((k) => `${k.replace(/_/g, " ")} ${JSON.stringify(h.before?.[k] ?? null)} → ${JSON.stringify(h.after?.[k] ?? null)}`).join("; ")}`;
}

export default async function ControlRecord({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireGrcCap(`/grc/controls/${id}`, "controls.view");
  const c = await getControl(id);
  if (!c) notFound();
  await grcLog("view", "grc_controls", c.id, c.ref, "Opened the control record");
  const [people, settings, history, risks] = await Promise.all([listPeople(), getSettings(), getControlHistory(c.id), listRisks()]);
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const canEdit = c.status === "active" && can(access, "controls.edit", c.department, c.owner_id);
  const canSelf = can(access, "controls.test", c.department, c.owner_id);
  const canAudit = level(access, "controls.audit") !== "none";
  const sources: TestSource[] = [...(canSelf ? (["self_assessment"] as TestSource[]) : []), ...(canAudit ? (["audit"] as TestSource[]) : [])];
  const linked = new Set(c.risks.map((r) => r.id));
  const linkable = risks
    .filter((r) => !linked.has(r.id) && !["closed", "archived"].includes(r.status))
    .map((r) => ({ id: r.id, label: `${r.ref} · ${r.title} (${r.department})` }));
  const mayCloseDeficiency = (ownerId: string) => ownerId !== access.userId && (canEdit || canAudit);
  const signOff = (t: ControlTest): { ok: boolean; why?: string } => {
    if (t.tested_by === access.userId) return { ok: false, why: "You performed this test; someone else signs it off." };
    if (t.source === "audit" ? !canAudit : !(canEdit || canSelf)) return { ok: false, why: "You cannot sign off this kind of test." };
    return { ok: true };
  };

  return (
    <div className="space-y-4">
      <Link href="/grc/controls" className="text-sm text-muted-foreground hover:underline">← Controls</Link>
      <header className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-card p-4">
        <div>
          <p className="text-xs text-muted-foreground">{c.ref} · {c.department} · {c.process}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            {c.title}
            {c.is_key && <span className="ml-2 rounded border px-1.5 align-middle text-xs font-semibold">KEY</span>}
          </h1>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span>Owner: <strong className="text-foreground">{c.owner_name}</strong></span>
            <span>{FREQUENCY_LABEL[c.frequency]}</span>
            <span>Last update: {fmtDateTime(c.updated_at)}</span>
            <span>Status: {c.status === "active" ? "Active" : `Retired — ${c.retired_reason}`}</span>
          </p>
        </div>
        <div className="flex flex-col items-end gap-2 text-sm">
          <div className="flex items-center gap-2"><span className="text-xs text-muted-foreground">Self-assessment</span><ResultBadge result={c.latest.self ? overallResult(c.latest.self.design_result, c.latest.self.operating_result) : null} /></div>
          <div className="flex items-center gap-2"><span className="text-xs text-muted-foreground">Audit test</span><ResultBadge result={c.latest.audit ? overallResult(c.latest.audit.design_result, c.latest.audit.operating_result) : null} /></div>
          {canEdit && <RetireControlButton controlId={c.id} />}
        </div>
      </header>

      <Card title={`Risks this control mitigates · ${c.risks.length}`}>
        <ul className="mb-3 divide-y text-sm">
          {c.risks.map((r) => (
            <li key={r.link_id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
              <Link href={`/grc/risks/${r.id}`} className="hover:underline">{r.ref} · {r.title}</Link>
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                {STATUS_LABEL[r.status as RiskStatus] ?? r.status}
                {canEdit && <UnlinkButton linkId={r.link_id} riskId={r.id} controlId={c.id} />}
              </span>
            </li>
          ))}
          {c.risks.length === 0 && <li className="py-1.5 text-muted-foreground">Not linked to any risk yet.</li>}
        </ul>
        {canEdit && <LinkRiskToControl controlId={c.id} risks={linkable} />}
      </Card>

      <Card title="Tests">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Test</th>
                <th scope="col" className="py-1.5 font-medium">Kind</th>
                <th scope="col" className="py-1.5 font-medium">Method · sample</th>
                <th scope="col" className="py-1.5 font-medium">Design</th>
                <th scope="col" className="py-1.5 font-medium">Operation</th>
                <th scope="col" className="py-1.5 font-medium">Tester · reviewer</th>
                <th scope="col" className="py-1.5 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {c.tests.map((t) => {
                const so = signOff(t);
                return (
                  <tr key={t.id} className="align-top">
                    <td className="py-2">
                      <span className="font-semibold">{t.ref}</span> · {fmtDate(t.test_date)}
                      <span className="block text-xs text-muted-foreground">{t.status === "final" ? "Signed off" : "Draft"}</span>
                      <span className="block max-w-xs text-xs">{t.conclusion}</span>
                    </td>
                    <td className="py-2 text-xs">{SOURCE_LABEL[t.source]}</td>
                    <td className="py-2 text-xs">{METHOD_LABEL[t.method]}{t.sample_size != null ? ` · ${t.exceptions ?? 0} exceptions in ${t.sample_size}` : ""}</td>
                    <td className="py-2"><ResultBadge result={t.design_result} /></td>
                    <td className="py-2"><ResultBadge result={t.operating_result} /></td>
                    <td className="py-2 text-xs">{nameOf.get(t.tested_by) ?? "—"}{t.reviewed_by ? ` · ${nameOf.get(t.reviewed_by) ?? "—"}` : ""}</td>
                    <td className="py-2 text-right">
                      {t.status === "draft" && <TestRowActions controlId={c.id} testId={t.id} canSignOff={so.ok} signOffReason={so.why} canDelete={t.tested_by === access.userId} />}
                    </td>
                  </tr>
                );
              })}
              {c.tests.length === 0 && <tr><td colSpan={7} className="py-3 text-muted-foreground">No tests yet.</td></tr>}
            </tbody>
          </table>
        </div>
        {sources.length > 0 && c.status === "active" && (
          <div className="mt-4"><TestForm controlId={c.id} sources={sources} /></div>
        )}
      </Card>

      <Card title={`Deficiencies · ${c.deficiencies.filter((d) => d.status !== "closed").length} open`}>
        <ul className="mb-3 divide-y text-sm">
          {c.deficiencies.map((d) => (
            <li key={d.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="font-medium">{d.ref} · {d.title}</p>
                <p className="text-xs text-muted-foreground">
                  {SEVERITY_LABEL[d.severity]} · {d.status === "open" ? "Open" : d.status === "remediating" ? "Remediation under way" : "Closed"} · owner {nameOf.get(d.owner_id) ?? "—"} · due {fmtDate(d.due_date)}
                </p>
                {d.remediation && <p className="text-xs">Remediation: {d.remediation}</p>}
                {d.closure_note && <p className="text-xs">Closed {fmtDate(d.closed_at)}: {d.closure_note}</p>}
              </div>
              <span className="flex flex-wrap items-center gap-2">
                {d.status !== "closed" && level(access, "actions.edit") !== "none" && (
                  <Link href={`/grc/actions/new?deficiency=${d.id}`} className="text-xs font-medium underline">+ Action</Link>
                )}
                <DeficiencyActions controlId={c.id} id={d.id} status={d.status} canClose={mayCloseDeficiency(d.owner_id)} />
              </span>
            </li>
          ))}
          {c.deficiencies.length === 0 && <li className="py-1.5 text-muted-foreground">None.</li>}
        </ul>
        {(canEdit || canSelf || canAudit) && c.status === "active" && <DeficiencyForm controlId={c.id} people={people} defaultOwner={c.owner_id} />}
      </Card>

      <Card title="Details">
        {!canEdit && <p className="mb-3 text-xs text-muted-foreground">Read-only for you{c.status === "retired" ? " (retired control)" : ""}.</p>}
        <ControlForm
          controlId={c.id}
          disabled={!canEdit}
          people={people}
          departments={[...new Set([...settings.departments, c.department])]}
          initial={{
            title: c.title, process: c.process, objective: c.objective, description: c.description ?? "", department: c.department,
            ownerId: c.owner_id, nature: c.nature, automation: c.automation, isKey: c.is_key, frequency: c.frequency, evidenceExpected: c.evidence_expected ?? "",
          }}
        />
      </Card>

      <Card title="History">
        {history.length ? (
          <ol className="space-y-2 text-sm">
            {history.map((h, i) => (
              <li key={i} className="flex flex-wrap gap-x-3 border-b pb-2 last:border-0">
                <span className="w-40 shrink-0 text-xs text-muted-foreground">{fmtDateTime(h.at)}</span>
                <span className="w-40 shrink-0 font-medium">{h.actor}</span>
                <span className="min-w-0 flex-1 break-words text-muted-foreground">{describe(h)}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">No history yet.</p>
        )}
      </Card>
    </div>
  );
}
