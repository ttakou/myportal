"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { getLegalAccess, level } from "@/lib/legal/access";

/** Corporate secretariat and reference library (ADV-05). The database enforces who may see or change board-restricted records. */

type V = Record<string, string | undefined>;
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const date = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const oneOf = (v: unknown, list: string[]) => (typeof v === "string" && list.includes(v) ? v : null);
async function tenant(): Promise<string | null> {
  const supabase = createClient();
  const { data } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
  return (data?.id as string) ?? null;
}

export async function saveEntity(v: V, id?: string): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "corporate.manage") === "none") return NOT_ALLOWED;
  if (clean(v.name).length < 2) return { ok: false, error: "Give the entity's name." };
  const row = {
    name: clean(v.name, 200),
    registration_no: clean(v.registration_no, 100) || null,
    jurisdiction: clean(v.jurisdiction, 120) || null,
    incorporated_on: date(v.incorporated_on),
    registered_office: clean(v.registered_office, 300) || null,
    share_capital: clean(v.share_capital, 200) || null,
    notes: clean(v.notes, 2000) || null,
  };
  const supabase = createClient();
  const { error } = id && isUuid(id) ? await supabase.from("legal_entities").update(row).eq("id", id) : await supabase.from("legal_entities").insert({ ...row, tenant_id: await tenant() });
  if (error) return { ok: false, error: error.code === "23505" ? "An entity with this name already exists." : "Could not save." };
  revalidatePath("/legal/corporate");
  return { ok: true };
}

const KINDS = ["board_meeting", "general_meeting", "resolution", "statutory_filing", "register_update", "statutes", "other"];

export async function saveCorporateRecord(v: V): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "corporate.manage") === "none") return NOT_ALLOWED;
  const kind = oneOf(v.kind, KINDS);
  if (!isUuid(v.entity_id) || !kind || clean(v.title).length < 3) return { ok: false, error: "Choose the entity and kind, and give a title." };
  const restricted = v.restricted === "true";
  if (restricted && level(a, "corporate.restricted") === "none") return { ok: false, error: "You cannot create board-restricted records." };
  const supabase = createClient();
  const { error } = await supabase.from("legal_corporate_records").insert({
    tenant_id: await tenant(),
    entity_id: v.entity_id,
    kind,
    title: clean(v.title, 300),
    record_date: date(v.record_date),
    restricted,
    summary: clean(v.summary, 4000) || null,
    filing_due: date(v.filing_due),
  });
  if (error) return { ok: false, error: "Could not save." };
  revalidatePath("/legal/corporate");
  return { ok: true };
}

export async function corporateStatus(id: string, status: "approved" | "filed" | "cancelled", v: V): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "corporate.manage") === "none" || !isUuid(id) || !["approved", "filed", "cancelled"].includes(status)) return NOT_ALLOWED;
  const patch: Record<string, unknown> = { status };
  if (status === "filed") {
    if (!date(v.filed_on)) return { ok: false, error: "Give the filing date." };
    patch.filed_on = date(v.filed_on);
    patch.filing_ref = clean(v.filing_ref, 200) || null;
  }
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_corporate_records").update(patch).eq("id", id).select("id");
  if (error || !data?.length) return { ok: false, error: "Could not update." };
  revalidatePath("/legal/corporate");
  return { ok: true };
}

const LIB_KINDS = ["law", "regulation", "template", "policy", "guidance", "precedent", "other"];

/** A new item, or a new version that supersedes an earlier one (kept, marked superseded). */
export async function saveLibraryItem(v: V): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "library.manage") === "none") return NOT_ALLOWED;
  const kind = oneOf(v.kind, LIB_KINDS);
  if (!kind || clean(v.title).length < 3) return { ok: false, error: "Give the kind and the title." };
  const supabase = createClient();
  const { error } = await supabase.from("legal_library_items").insert({
    tenant_id: await tenant(),
    kind,
    title: clean(v.title, 300),
    jurisdiction: clean(v.jurisdiction, 120) || null,
    source_ref: clean(v.source_ref, 300) || null,
    version_label: clean(v.version_label, 40) || "v1",
    effective_date: date(v.effective_date),
    supersedes_id: isUuid(v.supersedes_id) ? v.supersedes_id : null,
    summary: clean(v.summary, 4000) || null,
    tags: clean(v.tags, 300).split(",").map((t) => t.trim()).filter(Boolean).slice(0, 12),
    approved_by: a.userId,
  });
  if (error) return { ok: false, error: "Could not save." };
  revalidatePath("/legal/library");
  return { ok: true };
}

export async function withdrawLibraryItem(id: string): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "library.manage") === "none" || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_library_items").update({ status: "withdrawn" }).eq("id", id).select("id");
  if (error || !data?.length) return { ok: false, error: "Could not withdraw." };
  revalidatePath("/legal/library");
  return { ok: true };
}
