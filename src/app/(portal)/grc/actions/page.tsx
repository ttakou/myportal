import Link from "next/link";
import { Plus } from "lucide-react";
import { can, level, requireGrcCap } from "@/lib/grc/access";
import { listActions } from "@/lib/grc/actions-data";
import { listPeople } from "@/lib/grc/data";
import { ACTION_STATUS_LABEL, daysLate, isOverdue } from "@/lib/grc/actions";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { fmtDate } from "../_components/bits";

type SP = Promise<Record<string, string | undefined>>;

export default async function ActionsList({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireGrcCap("/grc/actions", "actions.view");
  const [actions, people] = await Promise.all([listActions(), listPeople()]);
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const today = new Date().toISOString().slice(0, 10);
  const view = sp.view ?? "mine";
  const me = access.userId;
  const queues = {
    mine: actions.filter((a) => a.owner_id === me && a.status !== "closed"),
    verify: actions.filter((a) => a.verifier_id === me && a.status === "submitted"),
    extensions: actions.filter((a) => a.extensions.some((e) => e.status === "pending" && e.requested_by !== me) && can(access, "actions.extend", a.department, null)),
    overdue: actions.filter((a) => isOverdue(a, today)),
    all: actions,
  } as const;
  const list = (queues[view as keyof typeof queues] ?? queues.mine).filter((a) => (sp.status ? a.status === sp.status : true));
  const tab = (key: keyof typeof queues, label: string) => (
    <Link
      href={`/grc/actions?view=${key}`}
      aria-current={view === key ? "page" : undefined}
      className={cn("-mb-px border-b-2 px-3 py-2 text-sm", view === key ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground")}
    >
      {label} · {queues[key].length}
    </Link>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Actions</h1>
          <p className="text-sm text-muted-foreground">Corrective actions from risks, audit findings and control deficiencies. Overdue is worked out from the approved due date; the original date is always kept.</p>
        </div>
        {level(access, "actions.edit") !== "none" && (
          <Link href="/grc/actions/new" className={buttonVariants({ size: "sm" })}><Plus className="h-4 w-4" /> New action</Link>
        )}
      </div>
      <nav aria-label="Action queues" className="flex flex-wrap gap-1 border-b">
        {tab("mine", "My actions")}
        {tab("verify", "To verify")}
        {tab("extensions", "Extension requests")}
        {tab("overdue", "Overdue")}
        {tab("all", "All I may see")}
      </nav>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[960px] text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Ref</th>
              <th scope="col" className="px-3 py-2 font-medium">Action</th>
              <th scope="col" className="px-3 py-2 font-medium">Source</th>
              <th scope="col" className="px-3 py-2 font-medium">Owner · verifier</th>
              <th scope="col" className="px-3 py-2 font-medium">Due (original)</th>
              <th scope="col" className="px-3 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {list.map((a) => {
              const late = daysLate(a, today);
              return (
                <tr key={a.id} className="hover:bg-muted/30">
                  <td className="px-3 py-2 font-semibold"><Link href={`/grc/actions/${a.id}`} className="hover:underline">{a.ref}</Link></td>
                  <td className="px-3 py-2"><Link href={`/grc/actions/${a.id}`} className="hover:underline">{a.title}</Link><span className="block text-xs text-muted-foreground">{a.department} · {a.progress}%</span></td>
                  <td className="px-3 py-2 text-xs">{a.source ? `${a.source.kind === "risk" ? "Risk" : a.source.kind === "finding" ? "Finding" : "Deficiency"} ${a.source.ref}` : "—"}</td>
                  <td className="px-3 py-2 text-xs">{nameOf.get(a.owner_id) ?? "—"} · {nameOf.get(a.verifier_id) ?? "—"}</td>
                  <td className="px-3 py-2 text-xs">
                    {fmtDate(a.current_due)}
                    {a.current_due !== a.original_due && <span className="block text-muted-foreground">({fmtDate(a.original_due)})</span>}
                  </td>
                  <td className="px-3 py-2">
                    <span className="rounded-full border px-2 py-0.5 text-xs">{ACTION_STATUS_LABEL[a.status]}</span>
                    {late > 0 && <span className="ml-1.5 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-900">Overdue {late} d</span>}
                  </td>
                </tr>
              );
            })}
            {list.length === 0 && <tr><td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">Nothing here.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
