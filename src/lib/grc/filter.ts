import type { Risk } from "./data";
import { rating } from "./scoring";

/** Register filters, shared by the page and its CSV export. Pure. */
export function filterRisks(risks: Risk[], sp: Record<string, string | undefined>, me: string, approveOk: (r: Risk) => boolean, reviewer: boolean): Risk[] {
  const q = (sp.q ?? "").trim().toLowerCase();
  const status = sp.status ?? "open";
  return risks.filter((r) => {
    const s = (r.current ?? r.draft)?.residual_score ?? null;
    if (sp.view === "mine" && r.owner_id !== me) return false;
    if (sp.view === "decide" && !((r.status === "submitted" && approveOk(r) && r.submitted_by !== me) || (r.status === "approved" && reviewer && r.submitted_by !== me))) return false;
    if (sp.dept && r.department !== sp.dept) return false;
    if (sp.category && r.category !== sp.category) return false;
    if (status === "open" ? ["closed", "archived"].includes(r.status) : status !== "all" && r.status !== status) return false;
    if (sp.rating && (s == null || rating(s) !== sp.rating)) return false;
    if (sp.l && sp.i && !(r.current && String(r.current.residual_l) === sp.l && String(r.current.residual_i) === sp.i)) return false;
    if (q && ![r.ref, r.title, r.cause, r.event, r.consequence, r.owner_name, r.department].some((v) => v?.toLowerCase().includes(q))) return false;
    return true;
  });
}

