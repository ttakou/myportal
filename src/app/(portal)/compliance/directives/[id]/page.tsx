import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getSettings, getSource, listAssignments, listFiles, listMembers } from "@/lib/compliance/data";
import { ASSIGNMENT_CATEGORY_LABEL, ASSIGNMENT_STATUS_LABEL, ASSIGNMENT_STATUS_TONE, directiveProgress } from "@/lib/compliance/governance";
import { pct } from "@/lib/compliance/psc";
import { Card, fmtDate, fmtDateTime, today as todayIn } from "../../_components/ui";
import { CmpFileList } from "../../_components/file-list";
import { FileAttach } from "../../_components/stage2-forms";
import { AssignmentForm, AssignmentSteps } from "../../_components/governance-forms";

/** One directive: departmental requirements, their evidence and verification, individual and overall completion. */
export default async function DirectiveWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmpCap(`/compliance/directives/${id}`, "directives.view");
  const src = await getSource(id);
  if (!src || src.source_type !== "directive") {
    await cmpLog("access_denied", "cmp_sources", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/directives/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_directive_assignments", src.id, src.ref, "Opened the directive");
  const manage = level(access, "directives.manage");
  const [assignments, settings, members] = await Promise.all([listAssignments({ sourceId: src.id }), getSettings(), manage !== "none" ? listMembers() : Promise.resolve([])]);
  const files = await listFiles("assignment", assignments.map((a) => a.id));
  const today = todayIn();
  const p = directiveProgress(assignments, today);
  const canManageDept = (d: string) => manage === "all" || (manage === "assigned" && access.departments.includes(d));
  const departments = manage === "all" ? settings.departments : settings.departments.filter((d) => access.departments.includes(d));

  return (
    <div className="space-y-4">
      <header className="overflow-hidden rounded-lg border bg-card">
        <div className="bg-slate-900 p-4 text-white">
          <p className="text-xs text-slate-300"><span className="font-semibold text-white">{src.ref}</span> · Group / HQ directive · {src.version_label}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{src.title}</h1>
          <p className="mt-1 text-sm text-slate-300">{src.authority ?? "—"} · effective {fmtDate(src.effective_date)} · <Link href={`/compliance/sources/${src.id}`} className="underline">open in the legal register</Link></p>
        </div>
        <div className="grid grid-cols-2 gap-4 p-4 text-sm md:grid-cols-4">
          <div><p className="text-xs text-muted-foreground">Overall completion</p><p className="text-xl font-semibold">{pct(p.overall.rate)}</p><p className="text-xs text-muted-foreground">{p.overall.verified} of {p.overall.applicable} applicable verified</p></div>
          <div><p className="text-xs text-muted-foreground">Open</p><p className="text-xl font-semibold">{p.overall.open}</p></div>
          <div><p className="text-xs text-muted-foreground">Overdue</p><p className={`text-xl font-semibold ${p.overall.overdue ? "text-red-800" : ""}`}>{p.overall.overdue}</p></div>
          <div><p className="text-xs text-muted-foreground">Not applicable</p><p className="text-xl font-semibold">{p.overall.notApplicable}</p></div>
        </div>
      </header>

      <Card title="By department">
        <ul className="grid gap-2 text-sm md:grid-cols-3">
          {p.byDepartment.map((d) => (
            <li key={d.department} className="rounded-md border p-2">
              <p className="font-medium">{d.department}</p>
              <div className="mt-1 h-2 rounded bg-muted" aria-hidden="true"><div className="h-2 rounded bg-green-600" style={{ width: `${Math.round((d.progress.rate ?? 0) * 100)}%` }} /></div>
              <p className="mt-1 text-xs text-muted-foreground">{pct(d.progress.rate)} · {d.progress.verified}/{d.progress.applicable} verified{d.progress.overdue ? ` · ${d.progress.overdue} overdue` : ""}</p>
            </li>
          ))}
          {p.byDepartment.length === 0 && <li className="text-muted-foreground">Not yet assigned.</li>}
        </ul>
      </Card>

      <Card title={`Requirements · ${assignments.length}`}>
        <ul className="divide-y text-sm">
          {assignments.map((a) => {
            const fs = files.filter((f) => f.container_id === a.id);
            const isOwner = a.owner_id === access.userId;
            const mgr = canManageDept(a.department);
            const overdue = ["assigned", "in_progress"].includes(a.status) && a.due_date && a.due_date < today;
            return (
              <li key={a.id} className="py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{a.ref} · {a.requirement}</p>
                    <p className="text-xs text-muted-foreground">{ASSIGNMENT_CATEGORY_LABEL[a.category]} · {a.department} · {a.owner_name ?? "no owner"} · due {fmtDate(a.due_date)}{overdue && <strong className="text-red-800"> · overdue</strong>}</p>
                    {a.status_note && <p className="text-xs">{a.status_note}</p>}
                    {a.verified_at && <p className="text-xs text-muted-foreground">Closed by {a.verified_by_name ?? "—"}, {fmtDateTime(a.verified_at)}</p>}
                  </div>
                  <span className={`rounded-full border px-2 py-0.5 text-xs ${ASSIGNMENT_STATUS_TONE[a.status]}`}>{ASSIGNMENT_STATUS_LABEL[a.status]}</span>
                </div>
                <div className="mt-2 space-y-2">
                  <CmpFileList files={fs} />
                  {["assigned", "in_progress"].includes(a.status) && (isOwner || mgr) && <FileAttach container="assignment" id={a.id} back={`/compliance/directives/${src.id}`} text="Attach implementation evidence" />}
                  <AssignmentSteps sourceId={src.id} id={a.id} status={a.status} isOwner={isOwner} canManage={mgr} canVerify={mgr && !isOwner && a.submitted_by !== access.userId} />
                </div>
              </li>
            );
          })}
          {assignments.length === 0 && <li className="py-2 text-muted-foreground">No requirement assigned yet.</li>}
        </ul>
      </Card>

      {departments.length > 0 && manage !== "none" && (
        <Card title="Assign a requirement">
          <AssignmentForm sourceId={src.id} departments={departments} people={members.map((m) => ({ id: m.id, name: m.name }))} />
        </Card>
      )}
    </div>
  );
}
