import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { getAsmResponse, listContainerFiles, listMembers } from "@/lib/compliance/data";
import { createClient } from "@/lib/supabase/server";
import { ANSWER_REVIEW_LABEL, RATING_LABEL, RATING_TONE, RESPONSE_STATUS_LABEL, RESPONSE_STATUS_TONE } from "@/lib/compliance/completion";
import { EXCEPTION_STATUS_LABEL } from "@/lib/compliance/stage2";
import { Card, fmtDate, fmtDateTime } from "../../../_components/ui";
import { CmpFileList } from "../../../_components/file-list";
import { FileAttach } from "../../../_components/stage2-forms";
import { PrintButton } from "../../../_components/print-button";
import { AnswerEditor, AnswerReview, RespondentPick, ResponseSteps } from "../../../_components/completion-forms";

/** One department's self-assessment: answers and evidence, second-line review, certification. */
export default async function ResponseWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmp(`/compliance/assessments/responses/${id}`);
  const r = await getAsmResponse(id);
  if (!r) {
    await cmpLog("access_denied", "cmp_asm_responses", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/assessments/responses/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_asm_responses", r.id, r.campaign.ref, `Opened the ${r.department} self-assessment`);
  const supabase = createClient();
  const [{ data: respondent }, { data: reviewer }, files] = await Promise.all([
    supabase.rpc("cmp_asm_respondent", { p_id: r.id }),
    supabase.rpc("cmp_asm_reviewer", { p_id: r.id }),
    listContainerFiles("asm_response", r.id),
  ]);
  const editing = !!respondent && ["open", "returned"].includes(r.status) && r.campaign.status === "open";
  const reviewing = !!reviewer && r.status === "submitted" && access.userId !== r.submitted_by && access.userId !== r.respondent_id;
  const certifyLevel = level(access, "asm.certify");
  const canCertify = (certifyLevel === "all" || (certifyLevel === "assigned" && access.departments.includes(r.department))) && access.userId !== r.reviewed_by;
  const canAssign = level(access, "asm.manage") !== "none" || certifyLevel !== "none";
  const members = canAssign && ["open", "returned"].includes(r.status) ? await listMembers() : [];
  const byQ = new Map(r.answers.map((a) => [a.question_id, a]));
  const gapFor = new Map(r.gaps.map((g) => [g.asm_answer_id, g]));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs text-muted-foreground"><Link href={`/compliance/assessments/campaigns/${r.campaign.id}`} className="underline">{r.campaign.ref} · {r.campaign.title}</Link> · {r.campaign.period_label} · due {fmtDate(r.campaign.due_date)}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{r.department} self-assessment</h1>
          <p className="text-sm text-muted-foreground">Respondent {r.respondent_name ?? "any member of the department"}{r.submitted_at ? ` · submitted by ${r.submitted_by_name}, ${fmtDateTime(r.submitted_at)}` : ""}{r.reviewed_at ? ` · reviewed by ${r.reviewed_by_name}, ${fmtDateTime(r.reviewed_at)}` : ""}</p>
        </div>
        <span className={`rounded-full border px-2 py-0.5 text-xs ${RESPONSE_STATUS_TONE[r.status]}`}>{RESPONSE_STATUS_LABEL[r.status]}</span>
      </div>
      {r.review_note && <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{r.status === "returned" ? "Returned: " : "Reviewer: "}{r.review_note}</p>}
      {canAssign && ["open", "returned"].includes(r.status) && <Card title="Respondent"><RespondentPick responseId={r.id} current={r.respondent_id} people={members.map((m) => ({ id: m.id, name: m.name }))} /></Card>}

      <Card title={`Questions · ${r.questions.length}`}>
        <ol className="divide-y text-sm">
          {r.questions.map((q) => {
            const a = byQ.get(q.id);
            const gap = a ? gapFor.get(a.id) : undefined;
            return (
              <li key={q.id} className="py-3">
                <p className="font-medium">{q.ordinal}. {q.question}</p>
                <p className="text-xs text-muted-foreground">{q.evidence_required ? "Evidence required" : "No evidence required"}{q.control_ref ? ` · MyGRC control ${q.control_ref}` : ""}</p>
                {q.guidance && <p className="text-xs">{q.guidance}</p>}
                {a && editing ? (
                  <AnswerEditor responseId={r.id} answerId={a.id} initial={{ rating: a.rating ?? "", comment: a.comment ?? "" }} />
                ) : (
                  <p className="mt-1 text-sm"><span className={a?.rating ? RATING_TONE[a.rating] : "text-muted-foreground"}>{a?.rating ? RATING_LABEL[a.rating] : "Not answered"}</span>{a?.comment ? ` — ${a.comment}` : ""}</p>
                )}
                {a && r.status !== "open" && r.status !== "returned" && (
                  <p className="mt-1 text-xs">Review: <strong>{ANSWER_REVIEW_LABEL[a.review]}</strong>{a.review_note ? ` — ${a.review_note}` : ""}{gap && <> · follow-up <Link href={`/compliance/exceptions/${gap.id}`} className="underline">{gap.ref}</Link> ({EXCEPTION_STATUS_LABEL[gap.status]})</>}</p>
                )}
                {a && reviewing && <div className="mt-1"><AnswerReview responseId={r.id} answerId={a.id} review={a.review} /></div>}
              </li>
            );
          })}
        </ol>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Steps" className="lg:col-span-2">
          <ResponseSteps id={r.id} status={r.status} canSubmit={editing} canReview={reviewing} canCertify={canCertify && r.status === "reviewed"} />
          {r.status === "submitted" && !reviewing && <p className="mt-2 text-xs text-muted-foreground">A second-line reviewer other than the respondent reviews each answer.</p>}
        </Card>
        <Card title={`Evidence · ${files.length}`}>
          <CmpFileList files={files} />
          {editing && <div className="mt-3"><FileAttach container="asm_response" id={r.id} back={`/compliance/assessments/responses/${r.id}`} text="Attach evidence" /></div>}
        </Card>
      </div>

      {r.status === "certified" && r.certification && (
        <section className="rounded-lg border-2 border-green-700 bg-card p-6 print:break-inside-avoid">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-lg font-semibold">Management certification</h2>
            <PrintButton text="Print certificate" />
          </div>
          <p className="mt-3 text-sm">{r.certification}</p>
          <p className="mt-4 text-sm">Signed electronically by <strong>{r.certified_by_name}</strong> on {r.certified_at ? fmtDateTime(r.certified_at) : "—"}.</p>
          <p className="text-xs text-muted-foreground">Self-assessed by {r.submitted_by_name ?? "—"}; second-line review by {r.reviewed_by_name ?? "—"}; {r.gaps.length} follow-up action{r.gaps.length === 1 ? "" : "s"}.</p>
        </section>
      )}
    </div>
  );
}
