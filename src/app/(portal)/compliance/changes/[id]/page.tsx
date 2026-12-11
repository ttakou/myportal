import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getChange, getSettings, getSource, listChangeApprovers, listContainerFiles, listMembers, listObligations, listSources } from "@/lib/compliance/data";
import { createClient } from "@/lib/supabase/server";
import { CHANGE_ACTION_STATUS_LABEL, CHANGE_STATUS_LABEL, closureBlockers, IMPACT_REVIEW_LABEL } from "@/lib/compliance/governance";
import { OBLIGATION_STATUS_LABEL, SEVERITY_LABEL } from "@/lib/compliance/rules";
import { Card, fmtDate, fmtDateTime } from "../../_components/ui";
import { CmpFileList } from "../../_components/file-list";
import { FileAttach } from "../../_components/stage2-forms";
import { ChangeActionForm, ChangeActionSteps, ChangeForm, ChangeSteps, ImpactAdd, ImpactSteps } from "../../_components/governance-forms";

/** One regulatory change: versions compared, applicability and impact, affected obligations, actions, closure. */
export default async function ChangeWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmpCap(`/compliance/changes/${id}`, "changes.view");
  const c = await getChange(id);
  if (!c) {
    await cmpLog("access_denied", "cmp_reg_changes", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/changes/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_reg_changes", c.id, c.ref, "Opened the regulatory change");
  const supabase = createClient();
  const { data: manageable } = await supabase.rpc("cmp_change_manageable", { p_id: c.id });
  const canManage = !!manageable;
  const canApprove = level(access, "changes.approve") !== "none" && (c.approver_id ? c.approver_id === access.userId : c.created_by !== access.userId);
  const live = ["assessing", "implementing"].includes(c.status);
  const [files, settings, members, obligations, sources, approvers, newSrc, oldSrc] = await Promise.all([
    listContainerFiles("change", c.id),
    getSettings(),
    canManage ? listMembers() : Promise.resolve([]),
    canManage && live ? listObligations() : Promise.resolve([]),
    canManage && live && level(access, "sources.view") !== "none" ? listSources() : Promise.resolve([]),
    canManage && level(access, "changes.approve") !== "none" ? listChangeApprovers() : Promise.resolve([]),
    c.source_id ? getSource(c.source_id) : Promise.resolve(null),
    c.previous_source_id ? getSource(c.previous_source_id) : Promise.resolve(null),
  ]);
  const blockers = closureBlockers(c, c.impacts, c.actions);
  const linked = new Set(c.impacts.map((i) => i.obligation_id));
  const people = members.map((m) => ({ id: m.id, name: m.name }));
  const values = { title: c.title, change_source: c.change_source ?? "", source_id: c.source_id ?? "", previous_source_id: c.previous_source_id ?? "", published_on: c.published_on ?? "", effective_date: c.effective_date ?? "", transition_end: c.transition_end ?? "", impact: c.impact ?? "", department: c.department, summary: c.summary ?? "", gap: c.gap ?? "", owner_id: c.owner_id ?? "", approver_id: c.approver_id ?? "" };
  const clauseList = (s: typeof newSrc) => (s ? s.clauses.map((k) => <li key={k.id}><span className="font-medium">{k.clause_ref}</span>{k.summary ? ` — ${k.summary}` : ""}</li>) : null);

  return (
    <div className="space-y-4">
      <header className="overflow-hidden rounded-lg border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 bg-slate-900 p-4 text-white">
          <div>
            <p className="text-xs text-slate-300"><span className="font-semibold text-white">{c.ref}</span> · {c.department}{c.change_source ? ` · ${c.change_source}` : ""}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{c.title}</h1>
            <p className="mt-1 text-sm text-slate-300">Published {fmtDate(c.published_on)} · effective {fmtDate(c.effective_date)}{c.transition_end ? ` · transition to ${fmtDate(c.transition_end)}` : ""}</p>
          </div>
          <div className="flex flex-col items-end gap-1 text-sm">
            <span className="rounded-full bg-white px-2 py-0.5 text-xs text-slate-900">{CHANGE_STATUS_LABEL[c.status]}</span>
            {c.impact && <span className="text-xs text-slate-300">impact {SEVERITY_LABEL[c.impact]}</span>}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 text-sm md:grid-cols-4">
          <div><dt className="text-xs text-muted-foreground">Coordinator</dt><dd className="font-semibold">{c.owner_name ?? "—"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Approver</dt><dd className="font-semibold">{c.approver_name ?? "any approver except the registrant"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Obligations</dt><dd className="font-semibold">{c.impacts.length} linked · {c.impacts.filter((i) => i.review === "pending").length} to review</dd></div>
          <div><dt className="text-xs text-muted-foreground">Actions</dt><dd className="font-semibold">{c.actions.length} · {c.actions.filter((a) => a.status === "verified").length} verified</dd></div>
        </dl>
        <div className="space-y-2 border-t p-3">
          {live && blockers.length > 0 && <p className="text-xs text-amber-800">Before closing: {blockers.join(" · ")}.</p>}
          {c.status === "assessing" && (!c.impact || !c.gap) && <p className="text-xs text-amber-800">Record the impact rating and the gap to start implementation.</p>}
          {c.closure_note && <p className="text-sm">{c.status === "closed" ? "Closed" : "Declared not applicable"} by {c.closed_by_name}, {c.closed_at ? fmtDateTime(c.closed_at) : ""}: {c.closure_note}</p>}
          {live && <ChangeSteps id={c.id} status={c.status} canManage={canManage} canApprove={canApprove} />}
        </div>
      </header>

      {(c.summary || c.gap) && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="What changes"><p className="whitespace-pre-wrap text-sm">{c.summary ?? "—"}</p></Card>
          <Card title="Gap against current practice"><p className="whitespace-pre-wrap text-sm">{c.gap ?? "—"}</p></Card>
        </div>
      )}

      {(newSrc || oldSrc) && (
        <Card title="Versions compared">
          <div className="grid gap-4 text-sm md:grid-cols-2">
            <div>
              <p className="text-xs font-semibold text-muted-foreground">Previous {oldSrc ? <Link href={`/compliance/sources/${oldSrc.id}`} className="underline">{oldSrc.ref} · {oldSrc.version_label}</Link> : "—"}</p>
              {oldSrc?.summary && <p className="mt-1 whitespace-pre-wrap">{oldSrc.summary}</p>}
              <ul className="mt-2 space-y-1 text-xs">{clauseList(oldSrc)}</ul>
            </div>
            <div>
              <p className="text-xs font-semibold text-muted-foreground">New {newSrc ? <Link href={`/compliance/sources/${newSrc.id}`} className="underline">{newSrc.ref} · {newSrc.version_label}</Link> : "—"}</p>
              {newSrc?.summary && <p className="mt-1 whitespace-pre-wrap">{newSrc.summary}</p>}
              <ul className="mt-2 space-y-1 text-xs">{clauseList(newSrc)}</ul>
            </div>
          </div>
        </Card>
      )}

      <Card title={`Affected obligations · ${c.impacts.length}`}>
        <ul className="divide-y text-sm">
          {c.impacts.map((i) => (
            <li key={i.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div>
                <Link href={`/compliance/obligations/${i.obligation_id}`} className="font-medium hover:underline">{i.obligation_ref} · {i.obligation_title}</Link>
                <p className="text-xs text-muted-foreground">Linked at v{i.version_at_link}, now v{i.obligation_version} · {OBLIGATION_STATUS_LABEL[i.obligation_status] ?? i.obligation_status} · {IMPACT_REVIEW_LABEL[i.review]}{i.reviewed_by_name ? ` by ${i.reviewed_by_name}` : ""}{i.note ? ` — ${i.note}` : ""}</p>
              </div>
              {live && canManage && <ImpactSteps changeId={c.id} id={i.id} review={i.review} />}
            </li>
          ))}
          {c.impacts.length === 0 && <li className="py-2 text-muted-foreground">No obligation linked yet.</li>}
        </ul>
        {live && canManage && <div className="mt-3"><ImpactAdd changeId={c.id} obligations={obligations.filter((o) => !linked.has(o.id) && !["retired", "superseded"].includes(o.status)).map((o) => ({ id: o.id, label: `${o.ref} · ${o.title} (v${o.version})` }))} /></div>}
        <p className="mt-2 text-xs text-muted-foreground">“Obligation updated” is accepted only once the obligation has a newer validated version than when it was linked.</p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={`Implementation actions · ${c.actions.length}`}>
            <ul className="divide-y text-sm">
              {c.actions.map((a) => (
                <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                  <div>
                    <p className="font-medium">{a.title}</p>
                    <p className="text-xs text-muted-foreground">{a.owner_name ?? "no owner"} · due {fmtDate(a.due_date)} · {CHANGE_ACTION_STATUS_LABEL[a.status]}{a.verified_by_name ? ` by ${a.verified_by_name}` : ""}</p>
                    {a.done_note && <p className="text-xs">{a.done_note}</p>}
                  </div>
                  {live && <ChangeActionSteps changeId={c.id} id={a.id} status={a.status} isOwner={a.owner_id === access.userId} canManage={canManage} />}
                </li>
              ))}
              {c.actions.length === 0 && <li className="py-2 text-muted-foreground">No action yet.</li>}
            </ul>
            {live && canManage && <div className="mt-3"><ChangeActionForm changeId={c.id} people={people} /></div>}
          </Card>
          {live && canManage && (
            <Card title="Assessment">
              <ChangeForm id={c.id} initial={values} departments={[c.department, ...settings.departments.filter((d) => d !== c.department)]} sources={sources.map((s) => ({ id: s.id, label: `${s.ref} · ${s.title} (${s.version_label})` }))} people={people} approvers={approvers} canNameApprover={level(access, "changes.approve") !== "none"} />
            </Card>
          )}
        </div>
        <Card title={`Documents · ${files.length}`}>
          <CmpFileList files={files} />
          {live && (canManage || c.actions.some((a) => a.owner_id === access.userId && a.status === "open")) && <div className="mt-3"><FileAttach container="change" id={c.id} back={`/compliance/changes/${c.id}`} text="Attach the text, impact study or evidence" /></div>}
        </Card>
      </div>
    </div>
  );
}
