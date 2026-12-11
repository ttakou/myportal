import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { getObligation, getOccurrence, getSettings } from "@/lib/compliance/data";
import { deadlineFlag, FLAG_LABEL } from "@/lib/compliance/rules";
import { formatBytes } from "@/lib/legal/documents";
import { Card, Flag, fmtDate, fmtDateTime, OccurrenceStatus, SeverityBadge, today as todayIn } from "../../_components/ui";
import { EvidenceAdd, StartButton, SubmitPanel, VerifyPanel, WithdrawButton } from "../../_components/forms";

/** One activity: the source clause, deadline history, submissions with their evidence, and verification. */
export default async function OccurrenceWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmp(`/compliance/occurrences/${id}`);
  const c = await getOccurrence(id);
  if (!c) {
    await cmpLog("access_denied", "cmp_occurrences", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/occurrences/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_occurrences", c.id, c.obligation_ref, `Opened ${c.period_label}`);
  const [settings, detail] = await Promise.all([getSettings(), getObligation(c.obligation_id)]);
  const o = c.obligation;
  const me = access.userId;
  const actor = [o.owner_id, o.deputy_id].includes(me) || level(access, "obligations.approve") === "all";
  const verifyLevel = level(access, "evidence.verify");
  const pending = c.submissions.find((s) => s.status === "pending");
  const canVerify = !!pending && (verifyLevel === "all" || (verifyLevel === "assigned" && o.reviewer_id === me)) && pending.submitted_by !== me && !(o.severity === "critical" && [o.owner_id, o.deputy_id].includes(me));
  const open = ["scheduled", "in_progress", "rejected"].includes(c.status);
  const today = todayIn();
  const flag = deadlineFlag(c, today, settings.dueSoonDays);

  return (
    <div className="space-y-4">
      <header className="overflow-hidden rounded-lg border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 bg-slate-900 p-4 text-white">
          <div>
            <p className="text-xs text-slate-300"><Link href={`/compliance/obligations/${o.id}`} className="font-semibold text-white underline">{o.ref}</Link> · {o.category} · {o.department}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{o.title} — {c.period_label}</h1>
            <p className="mt-1 text-sm text-slate-300">Owner {o.owner_name ?? "—"}{o.deputy_name ? ` · deputy ${o.deputy_name}` : ""} · reviewer {o.reviewer_name ?? "Compliance team"}</p>
          </div>
          <div className="flex flex-col items-end gap-2"><SeverityBadge s={o.severity} /><OccurrenceStatus s={c.status} /></div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 text-sm md:grid-cols-4">
          <div><dt className="text-xs text-muted-foreground">Original deadline</dt><dd className="font-semibold">{fmtDate(c.original_due)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Current due date</dt><dd className="font-semibold">{fmtDate(c.due_date)}{c.due_date !== c.original_due ? " (changed with approval)" : ""}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Deadline</dt><dd><Flag f={flag} /></dd></div>
          <div><dt className="text-xs text-muted-foreground">Completed</dt><dd className="font-semibold">{c.completed_on ? `${fmtDate(c.completed_on)}${c.completed_late ? " — LATE" : " — on time"}` : "—"}</dd></div>
        </dl>
      </header>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {open && actor && !pending && (
            <Card title={c.status === "rejected" ? "Submit again" : "Submit evidence"} actions={c.status !== "in_progress" ? <StartButton id={c.id} /> : undefined}>
              {c.status === "rejected" && <p className="mb-2 text-sm text-red-800">The last submission was rejected — see the reviewer&apos;s reason below.</p>}
              <SubmitPanel occurrenceId={c.id} />
            </Card>
          )}
          <Card title={`Submissions · ${c.submissions.length}`}>
            <ol className="space-y-3 text-sm">
              {c.submissions.map((s) => (
                <li key={s.id} className={`rounded-md border p-3 ${s.status === "approved" ? "border-green-300 bg-green-50/50" : s.status === "rejected" ? "border-red-200" : "border-blue-200"}`}>
                  <p className="text-xs text-muted-foreground">
                    Submitted {fmtDateTime(s.submitted_at)} by {s.submitted_by_name} ·{" "}
                    <strong className={s.status === "approved" ? "text-green-800" : s.status === "rejected" ? "text-red-800" : "text-blue-900"}>{s.status === "pending" ? "awaiting verification" : s.status === "approved" ? "verified" : "rejected"}</strong>
                    {s.decided_at && s.decided_by_name ? ` by ${s.decided_by_name}, ${fmtDateTime(s.decided_at)}` : ""}
                  </p>
                  {s.note && <p className="mt-1 whitespace-pre-wrap">{s.note}</p>}
                  {s.decision_reason && <p className="mt-1 text-sm"><span className="text-muted-foreground">Reviewer:</span> {s.decision_reason}</p>}
                  <ul className="mt-2 space-y-1 text-xs">
                    {s.files.map((f) => (
                      <li key={f.id} className="flex flex-wrap gap-x-3">
                        {f.kind === "file" ? (
                          <>
                            <a href={`/compliance/files/${f.id}/download`} className="font-medium underline">{f.original_filename}</a>
                            <a href={`/compliance/files/${f.id}/download?inline=1`} target="_blank" rel="noreferrer" className="underline">view</a>
                            <span className="text-muted-foreground">{f.size_bytes ? formatBytes(f.size_bytes) : ""} · <span className="font-mono" title={f.sha256 ?? ""}>SHA-256 {f.sha256?.slice(0, 12)}…</span></span>
                          </>
                        ) : (
                          <span>{f.link_url ? <a href={f.link_url} target="_blank" rel="noreferrer noopener" className="font-medium underline">{f.link_url}</a> : null}{f.reference ? ` ${f.reference}` : ""}</span>
                        )}
                        <span className="text-muted-foreground">{f.uploaded_by_name}, {fmtDateTime(f.uploaded_at)}</span>
                      </li>
                    ))}
                    {s.files.length === 0 && <li className="text-muted-foreground">No evidence attached yet.</li>}
                  </ul>
                  {s.status === "pending" && actor && (
                    <div className="mt-3 space-y-2">
                      <EvidenceAdd occurrenceId={c.id} submissionId={s.id} />
                      <WithdrawButton occurrenceId={c.id} submissionId={s.id} />
                    </div>
                  )}
                  {s.status === "pending" && canVerify && s.id === pending?.id && <div className="mt-3"><VerifyPanel occurrenceId={c.id} submissionId={s.id} /></div>}
                  {s.status === "pending" && !canVerify && verifyLevel !== "none" && (
                    <p className="mt-2 text-xs text-muted-foreground">{s.submitted_by === me ? "You submitted this: another reviewer verifies it." : o.severity === "critical" && [o.owner_id, o.deputy_id].includes(me) ? "On a critical obligation the owner and deputy cannot verify." : "Verification is for the named reviewer."}</p>
                  )}
                </li>
              ))}
              {c.submissions.length === 0 && <li className="text-muted-foreground">Nothing submitted yet.</li>}
            </ol>
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="What is required">
            {o.description && <p className="whitespace-pre-wrap text-sm">{o.description}</p>}
            <p className="mt-2 text-sm"><span className="text-muted-foreground">Evidence:</span> {o.evidence_criteria ?? "as agreed with the reviewer"}</p>
            {c.note && <p className="mt-2 text-xs text-muted-foreground">{c.note}</p>}
          </Card>
          <Card title="Source">
            <ul className="space-y-2 text-sm">
              {(detail?.clauses ?? []).map((cl) => (
                <li key={cl.link_id}>
                  <Link href={`/compliance/sources/${cl.source_id}`} className="font-medium hover:underline">{cl.source_ref} · {cl.source_title} — {cl.clause_ref}</Link>
                  {cl.text && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{cl.text}</p>}
                </li>
              ))}
              {!detail?.clauses.length && <li className="text-muted-foreground">No clause linked.</li>}
            </ul>
          </Card>
          <Card title="Deadline history">
            <ul className="space-y-1 text-xs">
              <li>Original deadline {fmtDate(c.original_due)} (version {c.version}; never changes)</li>
              {c.due_date !== c.original_due && <li>Current due date {fmtDate(c.due_date)}</li>}
              <li>Status now: {FLAG_LABEL[flag]}</li>
              {c.verified_at && <li>Verified {fmtDateTime(c.verified_at)} by {c.verified_by_name}</li>}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
