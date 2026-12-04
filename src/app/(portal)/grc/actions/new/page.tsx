import Link from "next/link";
import { requireGrcCap } from "@/lib/grc/access";
import { getSettings, listPeople, listRisks } from "@/lib/grc/data";
import { listReleasedFindings } from "@/lib/grc/audit-data";
import { listControls } from "@/lib/grc/controls-data";
import { Card } from "../../_components/bits";
import { ActionForm } from "../../_components/action-forms";

type SP = Promise<Record<string, string | undefined>>;

export default async function NewAction({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireGrcCap("/grc/actions/new", "actions.edit");
  const [people, settings, risks, findings, controls] = await Promise.all([listPeople(), getSettings(), listRisks(), listReleasedFindings(), listControls()]);
  const riskOpts = risks.filter((r) => !["closed", "archived"].includes(r.status)).map((r) => ({ id: r.id, label: `${r.ref} · ${r.title}`, department: r.department }));
  const findingOpts = findings.filter((f) => f.status !== "closed").map((f) => ({ id: f.id, label: `${f.engagement_ref} ${f.ref} · ${f.title}`, department: f.department }));
  const defOpts = controls.flatMap((c) => c.deficiencies.filter((d) => d.status !== "closed").map((d) => ({ id: d.id, label: `${d.ref} · ${d.title} (${c.ref})`, department: c.department })));
  const pre = [...riskOpts, ...findingOpts, ...defOpts].find((o) => o.id === (sp.risk ?? sp.finding ?? sp.deficiency));
  return (
    <div className="space-y-4">
      <Link href="/grc/actions" className="text-sm text-muted-foreground hover:underline">← Actions</Link>
      <h1 className="text-2xl font-semibold tracking-tight">New action</h1>
      <Card>
        <ActionForm
          people={people}
          departments={settings.departments}
          risks={riskOpts}
          findings={findingOpts}
          deficiencies={defOpts}
          initial={{
            title: "",
            description: "",
            department: pre?.department ?? "",
            riskId: sp.risk ?? "",
            findingId: sp.finding ?? "",
            deficiencyId: sp.deficiency ?? "",
            ownerId: "",
            verifierId: access.userId,
            expectedEvidence: "",
            dueDate: "",
          }}
        />
      </Card>
    </div>
  );
}
