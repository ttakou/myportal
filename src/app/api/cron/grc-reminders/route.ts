import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * MyGRC daily reminders (Vercel Cron, see vercel.json): actions due in 7
 * days, overdue actions escalated weekly to the owner, their line manager and
 * the verifier, and risk reviews due. The rules live in the database function
 * grc_send_reminders; each notice is sent once per item and interval and
 * names references only. Then scheduled report delivery (grc_send_report_digests):
 * the latest approved snapshot, recipients re-checked at send time.
 * Guarded by CRON_SECRET like the other cron routes.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ ok: false, error: "CRON_SECRET not set" }, { status: 503 });
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ ok: false, error: "Service-role key missing" }, { status: 503 });
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await admin.rpc("grc_send_reminders", { p_today: today });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  const { data: reports, error: repErr } = await admin.rpc("grc_send_report_digests", { p_today: today });
  if (repErr) return NextResponse.json({ ok: false, sent: data ?? 0, error: repErr.message }, { status: 500 });
  // MyLegal court deadlines (CAL-02): 30/15/7/3/1-day reminders and weekly overdue escalation.
  const { data: legal, error: legalErr } = await admin.rpc("legal_send_reminders", { p_today: today });
  if (legalErr) return NextResponse.json({ ok: false, sent: data ?? 0, reports: reports ?? 0, error: legalErr.message }, { status: 500 });
  // MyLegal requests past their service target and powers of attorney nearing expiry.
  const { data: advice, error: adviceErr } = await admin.rpc("legal_send_advice_reminders", { p_today: today });
  if (adviceErr) return NextResponse.json({ ok: false, legal: legal ?? 0, error: adviceErr.message }, { status: 500 });
  // MyLegal statutory corporate filings coming due or overdue.
  const { data: corporate, error: corpErr } = await admin.rpc("legal_send_corporate_reminders", { p_today: today });
  if (corpErr) return NextResponse.json({ ok: false, advice: advice ?? 0, error: corpErr.message }, { status: 500 });
  // MyLegal replies due on pre-litigation claims and on registered letters.
  const { data: registers, error: regErr } = await admin.rpc("legal_send_register_reminders", { p_today: today });
  if (regErr) return NextResponse.json({ ok: false, corporate: corporate ?? 0, error: regErr.message }, { status: 500 });
  // MyCompliance: keep activities generated over the planning horizon, then remind owners and escalate overdue ones.
  const { data: generated, error: genErr } = await admin.rpc("cmp_generate_all", { p_today: today });
  if (genErr) return NextResponse.json({ ok: false, registers: registers ?? 0, error: genErr.message }, { status: 500 });
  const { data: compliance, error: cmpErr } = await admin.rpc("cmp_send_reminders", { p_today: today });
  if (cmpErr) return NextResponse.json({ ok: false, generated: generated ?? 0, error: cmpErr.message }, { status: 500 });
  // MyCompliance: permit renewals, expiry exceptions and reminders; missed deadlines become non-compliances; overdue actions.
  const { data: permits, error: prmErr } = await admin.rpc("cmp_permit_cycle", { p_today: today });
  if (prmErr) return NextResponse.json({ ok: false, compliance: compliance ?? 0, error: prmErr.message }, { status: 500 });
  const { data: exceptions, error: excErr } = await admin.rpc("cmp_auto_exceptions", { p_today: today });
  if (excErr) return NextResponse.json({ ok: false, permits: permits ?? 0, error: excErr.message }, { status: 500 });
  const { data: actionsDue, error: actErr } = await admin.rpc("cmp_action_reminders", { p_today: today });
  if (actErr) return NextResponse.json({ ok: false, exceptions: exceptions ?? 0, error: actErr.message }, { status: 500 });
  // MyCompliance domain registers: reminders; overdue/expired mandatory items raise a non-compliance (contractors: a review flag).
  const { data: registerItems, error: regItemErr } = await admin.rpc("cmp_register_cycle", { p_today: today });
  if (regItemErr) return NextResponse.json({ ok: false, actionsDue: actionsDue ?? 0, error: regItemErr.message }, { status: 500 });
  // MyCompliance directives and regulatory change: assignments / actions due or overdue, changes nearing their effective date.
  const { data: governance, error: govErr } = await admin.rpc("cmp_governance_cycle", { p_today: today });
  if (govErr) return NextResponse.json({ ok: false, registerItems: registerItems ?? 0, error: govErr.message }, { status: 500 });
  // MyCompliance replies to regulators, ethics reviews, acknowledgements.
  const { data: completion, error: complErr } = await admin.rpc("cmp_completion_cycle", { p_today: today });
  if (complErr) return NextResponse.json({ ok: false, governance: governance ?? 0, error: complErr.message }, { status: 500 });
  // MyCompliance scheduled report notices (a link only; figures are computed for each reader).
  const { data: cmpReports, error: cmpRepErr } = await admin.rpc("cmp_send_report_digests", { p_today: today });
  if (cmpRepErr) return NextResponse.json({ ok: false, actionsDue: actionsDue ?? 0, error: cmpRepErr.message }, { status: 500 });
  return NextResponse.json({ ok: true, sent: data ?? 0, reports: reports ?? 0, legal: legal ?? 0, advice: advice ?? 0, corporate: corporate ?? 0, registers: registers ?? 0, generated: generated ?? 0, compliance: compliance ?? 0, permits: permits ?? 0, exceptions: exceptions ?? 0, actionsDue: actionsDue ?? 0, complianceReports: cmpReports ?? 0, registerItems: registerItems ?? 0, governance: governance ?? 0, completion: completion ?? 0 });
}
