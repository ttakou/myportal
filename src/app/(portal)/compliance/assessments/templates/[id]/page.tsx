import { notFound } from "next/navigation";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { getAsmTemplate, listObligations } from "@/lib/compliance/data";
import { Card } from "../../../_components/ui";
import { AsmQuestionForm, DeleteQuestion, TemplateSteps } from "../../../_components/completion-forms";

/** An assessment template: its questions (fixed once active). */
export default async function TemplateWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmp(`/compliance/assessments/templates/${id}`);
  const t = await getAsmTemplate(id);
  if (!t) {
    await cmpLog("access_denied", "cmp_asm_templates", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/assessments/templates/${id}`);
    notFound();
  }
  const manage = level(access, "asm.manage") !== "none";
  const obligations = manage && t.status === "draft" && level(access, "obligations.view") !== "none" ? await listObligations() : [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs text-muted-foreground">{t.ref} · {t.status}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
          {t.description && <p className="text-sm text-muted-foreground">{t.description}</p>}
        </div>
        {manage && <TemplateSteps id={t.id} status={t.status} />}
      </div>
      <Card title={`Questions · ${t.questions.length}`}>
        <ol className="divide-y text-sm">
          {t.questions.map((q) => (
            <li key={q.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div>
                <p className="font-medium">{q.ordinal}. {q.question}</p>
                <p className="text-xs text-muted-foreground">{q.evidence_required ? "Evidence required" : "No evidence required"}{q.control_ref ? ` · MyGRC control ${q.control_ref}` : ""}</p>
                {q.guidance && <p className="text-xs">{q.guidance}</p>}
              </div>
              {manage && t.status === "draft" && <DeleteQuestion templateId={t.id} id={q.id} />}
            </li>
          ))}
          {t.questions.length === 0 && <li className="py-2 text-muted-foreground">No question yet.</li>}
        </ol>
        {manage && t.status === "draft" && <div className="mt-3"><AsmQuestionForm templateId={t.id} next={t.questions.length + 1} obligations={obligations.filter((o) => o.status === "active").map((o) => ({ id: o.id, label: `${o.ref} · ${o.title}` }))} /></div>}
      </Card>
    </div>
  );
}
