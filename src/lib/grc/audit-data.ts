import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { HistoryEntry } from "./data";
import type { EngagementStatus, FindingRating } from "./audit";

/** Audit loaders. Row-level security keeps working papers and draft findings to audit staff. */

type Row = Record<string, any>;

export interface UniverseItem {
  id: string;
  ref: string;
  name: string;
  department: string;
  description: string | null;
  inherent_risk: number;
  control_concern: number;
  change_level: number;
  financial_size: number;
  priority_score: number;
  last_audit_date: string | null;
  frequency_months: number;
  coverage_note: string | null;
  active: boolean;
}

export interface AuditPlan {
  id: string;
  year: number;
  version: number;
  status: "draft" | "approved" | "superseded";
  notes: string | null;
  change_reason: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_by: string | null;
  created_at: string;
}

export interface Engagement {
  id: string;
  ref: string;
  plan_id: string | null;
  universe_id: string | null;
  title: string;
  department: string;
  objective: string;
  scope: string | null;
  lead_id: string;
  reviewer_id: string | null;
  team_ids: string[];
  auditee_id: string | null;
  planned_start: string | null;
  planned_end: string | null;
  status: EngagementStatus;
  status_note: string | null;
  updated_at: string;
}

export interface Workpaper {
  id: string;
  ref: string;
  title: string;
  kind: string;
  content: string;
  evidence_note: string | null;
  status: "draft" | "in_review" | "signed_off";
  prepared_by: string;
  signed_off_by: string | null;
  signed_off_at: string | null;
  updated_at: string;
  notes: ReviewNote[];
}

export interface ReviewNote {
  id: string;
  workpaper_id: string;
  note: string;
  author_id: string;
  response: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}

export interface Finding {
  id: string;
  engagement_id: string;
  ref: string;
  title: string;
  department: string;
  criteria: string | null;
  condition: string | null;
  cause: string | null;
  effect: string | null;
  rating: FindingRating | null;
  recommendation: string | null;
  evidence_note: string | null;
  risk_id: string | null;
  control_id: string | null;
  repeat_of: string | null;
  status: "draft" | "released" | "responded" | "closed";
  released_at: string | null;
  response: string | null;
  response_agreement: "agree" | "partially_agree" | "disagree" | null;
  response_by: string | null;
  response_at: string | null;
  closure_note: string | null;
  closed_at: string | null;
  updated_at: string;
}

export interface AuditReport {
  id: string;
  engagement_id: string;
  version: number;
  status: "draft" | "final";
  summary: string;
  opinion: string | null;
  snapshot: Row;
  distribution: string[];
  issued_by: string | null;
  issued_at: string | null;
}

export async function listUniverse(): Promise<UniverseItem[]> {
  const supabase = createClient();
  const { data } = await supabase.from("grc_audit_universe").select("*").order("priority_score", { ascending: false }).order("name");
  return (data ?? []) as UniverseItem[];
}

export async function listPlans(): Promise<AuditPlan[]> {
  const supabase = createClient();
  const { data } = await supabase.from("grc_audit_plans").select("*").order("year", { ascending: false }).order("version", { ascending: false });
  return (data ?? []) as AuditPlan[];
}

export async function listEngagements(): Promise<Engagement[]> {
  const supabase = createClient();
  const { data } = await supabase.from("grc_engagements").select("*").order("planned_start", { ascending: true, nullsFirst: false }).order("ref");
  return (data ?? []) as Engagement[];
}

export async function getEngagement(id: string): Promise<{ engagement: Engagement; papers: Workpaper[]; findings: Finding[]; reports: AuditReport[] } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = createClient();
  const { data: e } = await supabase.from("grc_engagements").select("*").eq("id", id).maybeSingle();
  if (!e) return null;
  const [{ data: papers }, { data: findings }, { data: reports }] = await Promise.all([
    supabase.from("grc_workpapers").select("*, grc_review_notes(*)").eq("engagement_id", id),
    supabase.from("grc_findings").select("*").eq("engagement_id", id),
    supabase.from("grc_audit_reports").select("*").eq("engagement_id", id).order("version", { ascending: false }),
  ]);
  const num = (ref: string) => Number(ref.replace(/\D/g, "")) || 0;
  return {
    engagement: e as Engagement,
    papers: ((papers ?? []) as Row[])
      .map((p) => ({ ...(p as Workpaper), notes: ((p.grc_review_notes ?? []) as ReviewNote[]).sort((a, b) => a.created_at.localeCompare(b.created_at)) }))
      .sort((a, b) => num(a.ref) - num(b.ref)),
    findings: ((findings ?? []) as Finding[]).sort((a, b) => num(a.ref) - num(b.ref)),
    reports: (reports ?? []) as AuditReport[],
  };
}

export async function getEngagementHistory(id: string): Promise<HistoryEntry[]> {
  const supabase = createClient();
  const { data } = await supabase.rpc("grc_engagement_history", { p_engagement: id });
  return (data ?? []) as HistoryEntry[];
}

/** Released findings the user may see (management view), with their engagement. */
export async function listReleasedFindings(): Promise<(Finding & { engagement_ref: string; engagement_title: string })[]> {
  const supabase = createClient();
  const { data } = await supabase
    .from("grc_findings")
    .select("*, engagement:grc_engagements(ref, title)")
    .neq("status", "draft")
    .order("released_at", { ascending: false });
  return ((data ?? []) as Row[]).map((f) => {
    const e = Array.isArray(f.engagement) ? f.engagement[0] : f.engagement;
    return { ...(f as Finding), engagement_ref: (e?.ref as string) ?? "—", engagement_title: (e?.title as string) ?? "" };
  });
}

/** Final reports the user may read. */
export async function listFinalReports(): Promise<(AuditReport & { engagement_ref: string; engagement_title: string })[]> {
  const supabase = createClient();
  const { data } = await supabase
    .from("grc_audit_reports")
    .select("*, engagement:grc_engagements(ref, title)")
    .eq("status", "final")
    .order("issued_at", { ascending: false });
  return ((data ?? []) as Row[]).map((r) => {
    const e = Array.isArray(r.engagement) ? r.engagement[0] : r.engagement;
    return { ...(r as AuditReport), engagement_ref: (e?.ref as string) ?? "—", engagement_title: (e?.title as string) ?? "" };
  });
}

export async function getReport(id: string): Promise<(AuditReport & { engagement: Engagement | null }) | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("grc_audit_reports").select("*, engagement:grc_engagements(*)").eq("id", id).maybeSingle();
  if (!data) return null;
  const e = Array.isArray(data.engagement) ? data.engagement[0] : data.engagement;
  return { ...(data as AuditReport), engagement: (e as Engagement) ?? null };
}
