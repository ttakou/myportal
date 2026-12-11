import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { getCorrespondence, getSettings, listContainerFiles, listMembers, listObligations, listPermits, listSources } from "@/lib/compliance/data";
import { createClient } from "@/lib/supabase/server";
import { CORR_STATUS_LABEL, replyFlag } from "@/lib/compliance/completion";
import { Card, fmtDate, today as todayIn } from "../../_components/ui";
import { CmpFileList } from "../../_components/file-list";
import { FileAttach } from "../../_components/stage2-forms";
import { CorrespondenceForm } from "../../_components/completion-forms";

/** One letter: what it asks, the thread of replies, documents. */
export default async function LetterWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmp(`/compliance/correspondence/${id}`);
  const k = await getCorrespondence(id);
  if (!k) {
    await cmpLog("access_denied", "cmp_correspondence", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/correspondence/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_correspondence", k.id, k.ref, "Opened the letter");
  const supabase = createClient();
  const { data: editable } = await supabase.rpc("cmp_corr_editable", { p_id: k.id });
  const canEdit = !!editable;
  const [files, settings, members, sources, obligations, permits] = await Promise.all([
    listContainerFiles("correspondence", k.id),
    getSettings(),
    canEdit ? listMembers() : Promise.resolve([]),
    canEdit && level(access, "sources.view") !== "none" ? listSources() : Promise.resolve([]),
    canEdit && level(access, "obligations.view") !== "none" ? listObligations() : Promise.resolve([]),
    canEdit && level(access, "obligations.view") !== "none" ? listPermits() : Promise.resolve([]),
  ]);
  const flag = replyFlag(k, todayIn());
  const common = {
    departments: [k.department, ...settings.departments.filter((d) => d !== k.department)],
    people: members.map((m) => ({ id: m.id, name: m.name })),
    sources: sources.map((s) => ({ id: s.id, label: `${s.ref} · ${s.title}` })),
    obligations: obligations.map((o) => ({ id: o.id, label: `${o.ref} · ${o.title}` })),
    permits: permits.map((p) => ({ id: p.id, label: `${p.ref} · ${p.title}` })),
    canRestrict: level(access, "sources.validate") === "all" || level(access, "obligations.approve") === "all",
  };
  const values: Record<string, string> = {
    direction: k.direction, authority: k.authority, subject: k.subject, letter_ref: k.letter_ref ?? "", letter_date: k.letter_date ?? "", department: k.department,
    response_required: String(k.response_required), response_due: k.response_due ?? "", responded_on: k.responded_on ?? "", status: k.status, source_id: k.source_id ?? "",
    obligation_id: k.obligation_id ?? "", permit_id: k.permit_id ?? "", restricted: String(k.restricted), summary: k.summary ?? "", owner_id: k.owner_id ?? "",
  };
  const links = [
    k.source_ref ? <Link key="s" href={`/compliance/sources/${k.source_id}`} className="underline">{k.source_ref}</Link> : null,
    k.obligation_ref ? <Link key="o" href={`/compliance/obligations/${k.obligation_id}`} className="underline">{k.obligation_ref}</Link> : null,
    k.permit_ref ? <Link key="p" href={`/compliance/permits/${k.permit_id}`} className="underline">{k.permit_ref}</Link> : null,
  ].filter(Boolean);
  return (
    <div className="space-y-4">
      <header className="overflow-hidden rounded-lg border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 bg-slate-900 p-4 text-white">
          <div>
            <p className="text-xs text-slate-300"><span className="font-semibold text-white">{k.ref}</span> · {k.direction === "incoming" ? `from ${k.authority}` : `to ${k.authority}`} · {k.department}{k.restricted ? " · restricted" : ""}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{k.subject}</h1>
            <p className="mt-1 text-sm text-slate-300">{k.letter_ref ? `Ref. ${k.letter_ref} · ` : ""}dated {fmtDate(k.letter_date)} · logged {fmtDate(k.logged_on)}</p>
          </div>
          <div className="flex flex-col items-end gap-1 text-sm">
            <span className="rounded-full bg-white px-2 py-0.5 text-xs text-slate-900">{CORR_STATUS_LABEL[k.status]}</span>
            {flag === "late" && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-900">Reply overdue</span>}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 text-sm md:grid-cols-4">
          <div><dt className="text-xs text-muted-foreground">Reply</dt><dd className="font-semibold">{k.response_required ? `due ${fmtDate(k.response_due)}` : "not required"}{k.responded_on && <span className="block text-xs font-normal">replied {fmtDate(k.responded_on)}</span>}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Owner</dt><dd className="font-semibold">{k.owner_name ?? "—"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Concerns</dt><dd className="flex flex-wrap gap-x-2 text-xs">{links.length ? links : "—"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Thread</dt><dd className="text-xs">{k.thread.length ? k.thread.map((t) => <Link key={t.id} href={`/compliance/correspondence/${t.id}`} className="block underline">{t.ref} · {t.direction === "incoming" ? "←" : "→"} {fmtDate(t.letter_date ?? t.logged_on)}</Link>) : "—"}</dd></div>
        </dl>
      </header>
      {k.summary && <Card title="Summary"><p className="whitespace-pre-wrap text-sm">{k.summary}</p></Card>}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {canEdit && k.direction === "incoming" && k.status === "open" && (
            <Card title="Log the reply">
              <CorrespondenceForm replyTo={{ id: k.id, authority: k.authority, subject: k.subject, department: k.department }} {...common} />
            </Card>
          )}
          {canEdit && <Card title="Details"><CorrespondenceForm id={k.id} initial={values} {...common} /></Card>}
        </div>
        <Card title={`Documents · ${files.length}`}>
          <CmpFileList files={files} />
          {canEdit && <div className="mt-3"><FileAttach container="correspondence" id={k.id} back={`/compliance/correspondence/${k.id}`} text="Attach the letter / reply" /></div>}
        </Card>
      </div>
    </div>
  );
}
