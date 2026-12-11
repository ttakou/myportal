"use server";

import { createHash, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ActionResult } from "@/types/actions";
import { getCmpAccess } from "@/lib/compliance/access";
import { MAX_BYTES, mimeOf, precheck, safeName, sniff } from "@/lib/legal/documents";

/**
 * Evidence and source texts: one-time upload URL after the database's access
 * check, then the server re-reads the stored bytes, checks the type, hashes
 * them (SHA-256) and records the file. Nothing is overwritten.
 */

const BUCKET = "compliance-docs";
type Container = "submission" | "source" | "permit" | "exception" | "commitment" | "contract" | "register" | "assignment" | "lc_indicator" | "change" | "correspondence" | "asm_response";
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);

async function allowed(container: string, id: string): Promise<string | null> {
  const a = await getCmpAccess();
  if (!a.member || !["submission", "source", "permit", "exception", "commitment", "contract", "register", "assignment", "lc_indicator", "change", "correspondence", "asm_response"].includes(container) || !isUuid(id)) return null;
  const supabase = createClient();
  const { data: ok } = await supabase.rpc("cmp_file_can_add", { p_container: container, p_id: id });
  if (!ok) return null;
  const { data: t } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
  return (t?.id as string) ?? null;
}

export async function prepareFile(container: Container, id: string, filename: string, size: number): Promise<ActionResult & { path?: string; token?: string }> {
  const tenant = await allowed(container, id);
  if (!tenant) return NOT_ALLOWED;
  const bad = precheck(filename, size);
  if (bad) return { ok: false, error: bad };
  const admin = createAdminClient();
  if (!admin) return { ok: false, error: "Document storage is not configured." };
  const path = `${tenant}/${container}/${id}/${randomUUID()}-${safeName(filename)}`;
  const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: "Could not prepare the upload." };
  return { ok: true, path: data.path, token: data.token };
}

export async function finalizeFile(container: Container, id: string, path: string, filename: string, clientSha256: string, back: string): Promise<ActionResult> {
  const tenant = await allowed(container, id);
  const admin = createAdminClient();
  if (!tenant || !admin || typeof path !== "string" || !path.startsWith(`${tenant}/${container}/${id}/`)) return NOT_ALLOWED;
  const discard = () => admin.storage.from(BUCKET).remove([path]);
  const { data: blob } = await admin.storage.from(BUCKET).download(path);
  if (!blob) return { ok: false, error: "The upload did not arrive. Try again." };
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const why = bytes.length === 0 || bytes.length > MAX_BYTES ? "The file is empty or larger than 50 MB." : sniff(bytes, filename);
  if (why) {
    await discard();
    return { ok: false, error: why };
  }
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (clientSha256 && clientSha256.toLowerCase() !== sha) {
    await discard();
    return { ok: false, error: "The file changed in transit (checksum mismatch). Upload it again." };
  }
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_add_file", { p_container: container, p_id: id, p_path: path, p_filename: filename.slice(0, 300), p_mime: mimeOf(filename), p_size: bytes.length, p_sha256: sha });
  if (error) {
    await discard();
    return { ok: false, error: error.message };
  }
  if (back.startsWith("/compliance/")) revalidatePath(back);
  return { ok: true };
}
