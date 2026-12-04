"use server";

import { createHash, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ActionResult } from "@/types/actions";
import { getLegalAccess, legalLog, level } from "@/lib/legal/access";
import { MAX_BYTES, mimeOf, precheck, safeName, sniff } from "@/lib/legal/documents";

/**
 * Documents, evidence and legal hold (DOC-01..05). The browser uploads
 * straight to the private bucket through a one-time signed URL issued only
 * after the matter check; the server then re-reads the stored bytes, checks
 * the type, computes the SHA-256 and records the version. Nothing is trusted
 * from the browser except the bytes themselves.
 */

const BUCKET = "legal-docs";
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 2000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const dateOrNull = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const CATEGORIES = ["summons", "pleading", "opinion", "correspondence", "evidence", "judgment", "court_order", "engagement_letter", "contract", "other"];
const CLASSES = ["internal", "confidential", "privileged"];

async function canWork(matterId: string): Promise<{ tenant: string } | null> {
  const a = await getLegalAccess();
  if (!a.member || !isUuid(matterId)) return null;
  const supabase = createClient();
  const { data: ok } = await supabase.rpc("legal_matter_editable", { p_matter: matterId });
  if (!ok) return null;
  const { data: m } = await supabase.from("legal_matters").select("tenant_id").eq("id", matterId).maybeSingle();
  return m ? { tenant: String(m.tenant_id) } : null;
}

function refresh(matterId: string) {
  revalidatePath(`/legal/matters/${matterId}`);
  revalidatePath("/legal/holds");
}

/** Step 1: a one-time upload URL for this matter (after the access check). */
export async function prepareUpload(matterId: string, filename: string, size: number): Promise<ActionResult & { path?: string; token?: string }> {
  const m = await canWork(matterId);
  if (!m) return NOT_ALLOWED;
  const bad = precheck(filename, size);
  if (bad) return { ok: false, error: bad };
  const admin = createAdminClient();
  if (!admin) return { ok: false, error: "Document storage is not configured." };
  const path = `${m.tenant}/${matterId}/${randomUUID()}-${safeName(filename)}`;
  const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: "Could not prepare the upload." };
  return { ok: true, path: data.path, token: data.token };
}

export interface DocumentMeta {
  title: string;
  category: string;
  classification: string;
  author?: string;
  source?: string;
  receivedDate?: string;
  proceedingId?: string;
}

/** Step 2: hash and check what was stored, then record the document and/or its new version. */
export async function finalizeUpload(v: {
  matterId: string;
  documentId?: string;
  meta?: DocumentMeta;
  path: string;
  filename: string;
  clientSha256: string;
  note?: string;
}): Promise<ActionResult & { version?: number }> {
  const m = await canWork(v.matterId);
  const admin = createAdminClient();
  const discard = async () => {
    if (admin && typeof v.path === "string" && v.path.startsWith(`${m?.tenant ?? "x"}/${v.matterId}/`)) await admin.storage.from(BUCKET).remove([v.path]);
  };
  if (!m || !admin) return NOT_ALLOWED;
  if (typeof v.path !== "string" || !v.path.startsWith(`${m.tenant}/${v.matterId}/`)) return NOT_ALLOWED;

  const { data: blob, error: dlErr } = await admin.storage.from(BUCKET).download(v.path);
  if (dlErr || !blob) return { ok: false, error: "The upload did not arrive. Try again." };
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_BYTES) {
    await discard();
    return { ok: false, error: "The file is empty or larger than 50 MB." };
  }
  const why = sniff(bytes, v.filename);
  if (why) {
    await discard();
    return { ok: false, error: why };
  }
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (v.clientSha256 && v.clientSha256.toLowerCase() !== sha) {
    await discard();
    return { ok: false, error: "The file changed in transit (checksum mismatch). Upload it again." };
  }

  const supabase = createClient();
  let documentId = v.documentId;
  if (!documentId) {
    const meta = v.meta;
    if (!meta || clean(meta.title).length < 2 || !CATEGORIES.includes(meta.category) || !CLASSES.includes(meta.classification)) {
      await discard();
      return { ok: false, error: "Give the document a title, category and classification." };
    }
    const { data: doc, error } = await supabase
      .from("legal_documents")
      .insert({
        tenant_id: m.tenant,
        matter_id: v.matterId,
        proceeding_id: isUuid(meta.proceedingId) ? meta.proceedingId : null,
        title: clean(meta.title, 300),
        category: meta.category,
        classification: meta.classification,
        author: clean(meta.author, 200) || null,
        source: clean(meta.source, 200) || null,
        received_date: dateOrNull(meta.receivedDate),
      })
      .select("id")
      .single();
    if (error || !doc) {
      await discard();
      return { ok: false, error: "Could not record the document." };
    }
    documentId = String(doc.id);
  } else if (!isUuid(documentId)) {
    await discard();
    return NOT_ALLOWED;
  }
  const { data: version, error: vErr } = await supabase.rpc("legal_add_version", {
    p_document: documentId,
    p_path: v.path,
    p_filename: clean(v.filename, 300),
    p_mime: mimeOf(v.filename),
    p_size: bytes.length,
    p_sha256: sha,
    p_note: clean(v.note, 1000),
  });
  if (vErr) {
    await discard();
    return { ok: false, error: vErr.message };
  }
  refresh(v.matterId);
  return { ok: true, version: Number(version) };
}

/** DOC-02: re-read the stored bytes and compare with the recorded SHA-256. */
export async function verifyIntegrity(versionId: string, matterId: string): Promise<ActionResult & { match?: boolean }> {
  const a = await getLegalAccess();
  const admin = createAdminClient();
  if (!a.member || !isUuid(versionId) || !admin) return NOT_ALLOWED;
  const supabase = createClient();
  const { data: v } = await supabase.from("legal_document_versions").select("id, document_id, version, storage_path, sha256").eq("id", versionId).maybeSingle();
  if (!v) return NOT_ALLOWED;
  const { data: blob } = await admin.storage.from(BUCKET).download(String(v.storage_path));
  const sha = blob ? createHash("sha256").update(new Uint8Array(await blob.arrayBuffer())).digest("hex") : null;
  const match = sha === v.sha256;
  await supabase.rpc("legal_custody", {
    p_document: v.document_id,
    p_version: v.id,
    p_event: match ? "integrity_ok" : "integrity_failed",
    p_detail: match ? `v${v.version} matches sha256 ${v.sha256}` : `v${v.version}: stored file ${sha ? `hashes to ${sha}` : "is missing"}, expected ${v.sha256}`,
  });
  refresh(matterId);
  return { ok: true, match };
}

export async function disposeDocument(documentId: string, matterId: string, reason: string): Promise<ActionResult> {
  const a = await getLegalAccess();
  const admin = createAdminClient();
  if (!a.member || level(a, "matters.approve") === "none" || !isUuid(documentId) || !admin) return NOT_ALLOWED;
  if (!clean(reason)) return { ok: false, error: "Give the disposal reason (retention rule)." };
  const supabase = createClient();
  const { data: paths, error } = await supabase.rpc("legal_dispose_document", { p_document: documentId, p_reason: clean(reason, 1000) });
  if (error) return { ok: false, error: error.message };
  const list = ((paths ?? []) as unknown[]).map((p) => (typeof p === "string" ? p : String((p as Record<string, unknown>).legal_dispose_document ?? ""))).filter(Boolean);
  if (list.length) await admin.storage.from(BUCKET).remove(list);
  refresh(matterId);
  return { ok: true };
}

export async function placeHold(matterId: string, v: { documentIds: string[] | null; reason: string; custodian: string }): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "matters.approve") === "none" || !isUuid(matterId)) return NOT_ALLOWED;
  if (!clean(v.reason) || !clean(v.custodian)) return { ok: false, error: "Give the reason and the custodian." };
  const ids = v.documentIds ? v.documentIds.filter(isUuid) : null;
  if (ids && !ids.length) return { ok: false, error: "Choose the documents to hold, or hold the whole matter." };
  const supabase = createClient();
  const { data: m } = await supabase.from("legal_matters").select("tenant_id").eq("id", matterId).maybeSingle();
  if (!m) return NOT_ALLOWED;
  const { error } = await supabase.from("legal_holds").insert({
    tenant_id: m.tenant_id,
    matter_id: matterId,
    document_ids: ids,
    reason: clean(v.reason, 1000),
    custodian: clean(v.custodian, 200),
    approved_by: a.userId,
  });
  if (error) return { ok: false, error: "Could not place the hold." };
  refresh(matterId);
  return { ok: true };
}

export async function releaseHold(holdId: string, matterId: string, reason: string): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "matters.approve") === "none" || !isUuid(holdId)) return NOT_ALLOWED;
  if (!clean(reason)) return { ok: false, error: "Give the reason for releasing the hold." };
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_holds").update({ status: "released", release_reason: clean(reason, 1000) }).eq("id", holdId).eq("status", "active").select("id");
  if (error || !data?.length) return { ok: false, error: "Could not release the hold." };
  await legalLog("workflow", "legal_holds", holdId, null, `Hold released: ${clean(reason, 500)}`);
  refresh(matterId);
  return { ok: true };
}
