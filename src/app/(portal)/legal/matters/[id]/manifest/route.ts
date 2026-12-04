import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getLegalAccess, legalLog, level } from "@/lib/legal/access";
import { listDocuments } from "@/lib/legal/data";
import { legalCsv, notFoundResponse } from "@/lib/legal/csv";
import { CUSTODY_LABEL, DOC_CATEGORY_LABEL, DOC_CLASS_LABEL } from "@/lib/legal/documents";

export const dynamic = "force-dynamic";

/** DOC-05: evidence export manifest — every version with its SHA-256 and the timestamped handling log. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await getLegalAccess();
  if (!access.member || level(access, "reports.export") === "none" || !/^[0-9a-f-]{36}$/i.test(id)) {
    if (access.userId) await legalLog("access_denied", "export", null, null, `/legal/matters/${id}/manifest`);
    return notFoundResponse();
  }
  const supabase = createClient();
  const { data: m } = await supabase.from("legal_matters").select("id, ref, title").eq("id", id).maybeSingle();
  if (!m) return notFoundResponse();
  const docs = await listDocuments(id);
  for (const d of docs) await supabase.rpc("legal_custody", { p_document: d.id, p_version: null, p_event: "export", p_detail: `Evidence manifest of ${m.ref}` });
  await legalLog("export", "legal_documents", m.id, m.ref, `Evidence manifest, ${docs.length} documents`);
  const rows: (string | number | null)[][] = [];
  for (const d of docs) {
    for (const v of d.versions) {
      rows.push([d.ref, d.title, DOC_CATEGORY_LABEL[d.category] ?? d.category, DOC_CLASS_LABEL[d.classification], `v${v.version}`, v.original_filename, v.size_bytes, v.sha256, v.uploaded_by_name, v.uploaded_at, d.held ? "Yes" : "No", d.disposed_at ? `Disposed ${d.disposed_at}` : "", ""]);
    }
    for (const c of [...d.custody].reverse()) {
      const ver = d.versions.find((x) => x.id === c.version_id);
      rows.push([d.ref, d.title, "", "", ver ? `v${ver.version}` : "", "", "", "", c.actor_name, c.at, "", "", `${CUSTODY_LABEL[c.event] ?? c.event}${c.detail ? ` — ${c.detail}` : ""}`]);
    }
  }
  return legalCsv(
    `mylegal-evidence-manifest-${m.ref}-${new Date().toISOString().slice(0, 10)}.csv`,
    `Evidence manifest — ${m.ref} · ${m.title}`,
    "Documents the exporter may see (privileged ones only for the legal team)",
    ["Document", "Title", "Category", "Classification", "Version", "File name", "Bytes", "SHA-256", "By", "When (UTC)", "On hold", "Disposal", "Handling event"],
    rows,
  );
}
