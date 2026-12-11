import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { getObligation, getSettings, listClauseOptions, listExceptions, listMembers, listPermits } from "@/lib/compliance/data";
import { EXCEPTION_STATUS_LABEL } from "@/lib/compliance/stage2";
import { PermitLinker } from "../../_components/stage2-forms";
import { createClient } from "@/lib/supabase/server";
import { deadlineFlag, FREQUENCY_LABEL, SEVERITY_LABEL } from "@/lib/compliance/rules";
import { Card, Flag, fmtDate, fmtDateTime, OccurrenceStatus, SeverityBadge, StatusBadge, today as todayIn } from "../../_components/ui";
import { ClauseLinker, EventOccurrenceForm, ObligationForm, TransitionBar, UnlinkClause } from "../../_components/forms";

const money = (n: number | null, c: string | null) => (n == null || !c ? "—" : `${new Intl.NumberFormat("en-GB").format(n)} ${c}`);

/** One obligation: source clauses, owner and reviewer, schedule, activities, versions. */
export default async function ObligationWorkspace({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const access = await requireCmp(`/compliance/obligations/${id}`);
  const o = await getObligation(id);
  if (!o) {
    await cmpLog("access_denied", "cmp_obligations", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/obligations/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_obligations", o.id, o.ref, "Opened the obligation");
  const supabase = createClient();
  const [{ data: editable }, settings, members, clauseOptions, permits, exceptions] = await Promise.all([
    supabase.rpc("cmp_obligation_editable", { p_id: o.id }),
    getSettings(),
    listMembers(),
    listClauseOptions(),
    listPermits(),
    listExceptions({ obligationId: o.id }),
  ]);
  const permitId = o.permit_id;
  const permit = permits.find((p) => p.id === permitId);
  const canEdit = !!editable;
  const canApprove = level(access, "obligations.approve") !== "none";
  const canValidate = level(access, "sources.validate") !== "none";
  const closed = ["retired", "superseded", "not_applicable"].includes(o.status);
  const today = todayIn();
  const live = o.occurrences.filter((x) => x.status !== "cancelled");
  const next = live.find((x) => ["scheduled", "in_progress", "rejected", "submitted"].includes(x.status) && x.due_date >= today);
  const overdue = live.filter((x) => ["scheduled", "in_progress", "rejected", "submitted"].includes(x.status) && x.due_date < today);
  const done = live.filter((x) => ["verified", "remediated"].includes(x.status));
  const late = done.filter((x) => x.completed_late);
  const tab = ["activities", "sources", "exceptions", "details", "history"].includes(sp.tab ?? "") ? (sp.tab as string) : "activities";
  const tabs = [
    { key: "activities", label: "Activities", count: live.length },
    { key: "sources", label: "Source clauses", count: o.clauses.length },
    { key: "exceptions", label: "Non-compliance", count: exceptions.filter((e) => !["closed", "cancelled"].includes(e.status)).length },
    { key: "details", label: "Details", count: 0 },
    { key: "history", label: "Versions", count: o.versions.length },
  ];
  const deptOptions = access.grants.some((g) => g.permissions["obligations.edit"] === "all") ? settings.departments : [...new Set([o.department, ...settings.departments.filter((d) => access.departments.includes(d))])];

  return (
    <div className="space-y-4">
      <header className="overflow-hidden rounded-lg border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 bg-slate-900 p-4 text-white">
          <div className="min-w-0">
            <p className="text-xs text-slate-300"><span className="font-semibold text-white">{o.ref}</span> · {o.category} · {o.department} · version {o.version}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{o.title}</h1>
            <p className="mt-1 text-sm text-slate-300">{[o.authority && `to ${o.authority}`, o.entity, o.asset].filter(Boolean).join(" · ") || "—"}</p>
          </div>
          <div className="flex flex-col items-end gap-2"><SeverityBadge s={o.severity} /><StatusBadge s={o.status} /></div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-b p-4 text-sm md:grid-cols-3 lg:grid-cols-6">
          <div><dt className="text-xs text-muted-foreground">Owner</dt><dd className="font-semibold">{o.owner_name ?? <span className="text-red-800">not assigned</span>}{o.deputy_name && <span className="block text-xs font-normal">deputy {o.deputy_name}</span>}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Reviewer</dt><dd className="font-semibold">{o.reviewer_name ?? "Compliance team"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Schedule</dt><dd className="font-semibold">{FREQUENCY_LABEL[o.frequency]}{o.first_due ? ` from ${fmtDate(o.first_due)}` : ""}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Next due</dt><dd className="font-semibold">{next ? `${fmtDate(next.due_date)} · ${next.period_label}` : "—"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Track record</dt><dd className="font-semibold">{done.length} done · <span className={late.length ? "text-orange-800" : ""}>{late.length} late</span> · <span className={overdue.length ? "text-red-800" : ""}>{overdue.length} overdue</span></dd></div>
          <div><dt className="text-xs text-muted-foreground">Exposure if missed</dt><dd className="font-semibold">{money(o.exposure_amount, o.exposure_currency)}</dd></div>
        </dl>
        <div className="space-y-2 p-4">
          {o.review_required && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">Review required: {o.review_reason}</p>}
          {o.status_reason && <p className="text-sm text-muted-foreground">{o.status_reason}</p>}
          <p className="text-xs text-muted-foreground">
            {o.approved_at ? `Approved ${fmtDateTime(o.approved_at)} by ${o.approved_by_name}` : "Not yet approved"} · {o.mandatory ? "mandatory (cannot be waived)" : "discretionary"} · registered {fmtDate(o.created_at)}
          </p>
          <TransitionBar id={o.id} status={o.status} canEdit={canEdit} canApprove={canApprove} canValidate={canValidate} deletable={canEdit && o.status === "draft" && o.version === 1 && o.occurrences.length === 0} />
        </div>
        <nav aria-label="Obligation workspace" className="flex flex-wrap gap-1 border-t px-2">
          {tabs.map((t) => (
            <Link key={t.key} href={`/compliance/obligations/${o.id}?tab=${t.key}`} aria-current={tab === t.key ? "page" : undefined} className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t.key ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
              {t.label}
              {t.count ? <span className="ml-1.5 rounded-full bg-muted px-1.5 text-[11px] tabular-nums">{t.count}</span> : null}
            </Link>
          ))}
        </nav>
      </header>

      {tab === "activities" && (
        <Card title={`Activities · ${live.length}`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1.5 font-medium">Period</th>
                  <th scope="col" className="py-1.5 font-medium">Original deadline</th>
                  <th scope="col" className="py-1.5 font-medium">Due</th>
                  <th scope="col" className="py-1.5 font-medium">Status</th>
                  <th scope="col" className="py-1.5 font-medium">Deadline</th>
                  <th scope="col" className="py-1.5 font-medium">Verified</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {o.occurrences.map((x) => (
                  <tr key={x.id} className={`relative cursor-pointer hover:bg-muted/50 ${x.status === "cancelled" ? "text-muted-foreground" : ""}`}>
                    <td className="py-1.5"><Link href={`/compliance/occurrences/${x.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{x.period_label}</Link> <span className="text-xs text-muted-foreground">v{x.version}</span></td>
                    <td className="py-1.5 text-xs">{fmtDate(x.original_due)}</td>
                    <td className="py-1.5 text-xs">{fmtDate(x.due_date)}</td>
                    <td className="py-1.5"><OccurrenceStatus s={x.status} /></td>
                    <td className="py-1.5"><Flag f={deadlineFlag(x, today, settings.dueSoonDays)} /></td>
                    <td className="py-1.5 text-xs">{x.verified_at ? `${fmtDate(x.completed_on)} · ${x.verified_by_name}` : x.note ?? ""}</td>
                  </tr>
                ))}
                {o.occurrences.length === 0 && <tr><td colSpan={6} className="py-3 text-muted-foreground">{o.status === "active" ? "No activity in the planning horizon." : "Activities are generated when the obligation is approved."}</td></tr>}
              </tbody>
            </table>
          </div>
          {o.frequency === "event" && o.status === "active" && (canEdit || canApprove || [o.owner_id, o.deputy_id].includes(access.userId)) && (
            <div className="mt-4 rounded-md border p-3"><p className="mb-2 text-xs text-muted-foreground">Event-triggered obligation: create an activity when the event happens.</p><EventOccurrenceForm obligationId={o.id} /></div>
          )}
        </Card>
      )}

      {tab === "sources" && (
        <Card title={`Source clauses · ${o.clauses.length}`}>
          <ul className="mb-3 divide-y text-sm">
            {o.clauses.map((c) => (
              <li key={c.link_id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <div className="min-w-0">
                  <Link href={`/compliance/sources/${c.source_id}`} className="font-medium hover:underline">{c.source_ref} · {c.source_title} — {c.clause_ref}</Link>
                  <span className={`ml-2 text-xs ${c.validated ? "text-green-800" : "font-semibold text-amber-800"}`}>{c.validated ? "validated by Legal" : "not yet validated"}</span>
                  {c.source_status !== "current" && <span className="ml-2 text-xs font-semibold text-orange-800">source {c.source_status}</span>}
                  {c.text && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{c.text}</p>}
                </div>
                {canEdit && ["draft", "pending_validation"].includes(o.status) && <UnlinkClause linkId={c.link_id} obligationId={o.id} />}
              </li>
            ))}
            {o.clauses.length === 0 && <li className="py-2 text-muted-foreground">No clause linked: the obligation cannot be approved without one.</li>}
          </ul>
          {canEdit && !closed && <ClauseLinker obligationId={o.id} options={clauseOptions.filter((c) => !o.clauses.some((x) => x.clause_id === c.id))} />}
        </Card>
      )}

      {tab === "exceptions" && (
        <Card title={`Non-compliance · ${exceptions.length}`} actions={<Link href="/compliance/exceptions" className="text-xs underline">Register</Link>}>
          <ul className="divide-y text-sm">
            {exceptions.map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                <Link href={`/compliance/exceptions/${e.id}`} className="hover:underline">{e.ref} · {e.title}</Link>
                <span className="text-xs text-muted-foreground">{fmtDate(e.detected_on)} · {EXCEPTION_STATUS_LABEL[e.status]}</span>
              </li>
            ))}
            {exceptions.length === 0 && <li className="py-1.5 text-muted-foreground">No breach recorded. Report one from the activity concerned.</li>}
          </ul>
        </Card>
      )}

      {tab === "details" && (
        <Card title="Permit">
          {permit ? <p className="mb-2 text-sm">Implements a condition of <Link href={`/compliance/permits/${permit.id}`} className="font-medium underline">{permit.ref} · {permit.title}</Link></p> : <p className="mb-2 text-sm text-muted-foreground">Not linked to a permit.</p>}
          {canEdit && !closed && <PermitLinker obligationId={o.id} current={permitId} permits={permits.filter((p) => !["superseded", "surrendered"].includes(p.status)).map((p) => ({ id: p.id, label: `${p.ref} · ${p.title}` }))} />}
        </Card>
      )}

      {tab === "details" && (
        <Card title="Details">
          <ObligationForm
            id={o.id}
            locked={!canEdit || closed}
            departments={deptOptions}
            categories={[...new Set([o.category, ...settings.categories])]}
            entities={settings.entities}
            assets={settings.assets}
            people={members.map((m) => ({ id: m.id, name: m.name }))}
            initial={{
              _status: o.status,
              title: o.title,
              description: o.description ?? "",
              category: o.category,
              department: o.department,
              entity: o.entity ?? "",
              asset: o.asset ?? "",
              authority: o.authority ?? "",
              owner_id: o.owner_id ?? "",
              deputy_id: o.deputy_id ?? "",
              reviewer_id: o.reviewer_id ?? "",
              frequency: o.frequency,
              first_due: o.first_due ?? "",
              effective_from: o.effective_from ?? "",
              effective_to: o.effective_to ?? "",
              evidence_criteria: o.evidence_criteria ?? "",
              severity: o.severity,
              mandatory: String(o.mandatory),
              exposure_amount: o.exposure_amount != null ? String(o.exposure_amount) : "",
              exposure_currency: o.exposure_currency ?? "XAF",
            }}
          />
          {o.evidence_criteria && <p className="mt-3 text-xs text-muted-foreground">Severity {SEVERITY_LABEL[o.severity]}: evidence on {o.severity === "critical" ? "critical obligations is verified by someone other than the owner or deputy" : "every activity is verified by someone other than the person who submitted it"}.</p>}
        </Card>
      )}

      {tab === "history" && (
        <Card title={`Approved versions · ${o.versions.length}`}>
          <ul className="divide-y text-sm">
            {o.versions.map((v) => <li key={v.version} className="py-1.5">Version {v.version} · approved {fmtDateTime(v.approved_at)} by {v.approved_by_name ?? "—"}</li>)}
            {o.versions.length === 0 && <li className="py-1.5 text-muted-foreground">Not yet approved.</li>}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">Each approval keeps a snapshot of the obligation. Changing an approved obligation creates a new version; activities already started keep their original deadline, and every change is in the audit trail.</p>
        </Card>
      )}
    </div>
  );
}
