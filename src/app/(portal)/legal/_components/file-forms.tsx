"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { ACCEPT, precheck } from "@/lib/legal/documents";
import { finalizeFile, prepareFile, shareFile } from "../file-actions";

async function sha256Hex(file: File): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Attach a file to a request, corporate record or library item. */
export function FileUpload({ container, id, label = "Attach a file" }: { container: "advice" | "corporate" | "library" | "claim" | "correspondence"; id: string; label?: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const go = async (file: File) => {
    setError(null);
    const bad = precheck(file.name, file.size);
    if (bad) return setError(bad);
    try {
      setStep("Fingerprint…");
      const sha = await sha256Hex(file);
      setStep("Preparing…");
      const prep = await prepareFile(container, id, file.name, file.size);
      if (!prep.ok || !prep.path || !prep.token) throw new Error(prep.error ?? "Could not prepare the upload.");
      setStep("Uploading…");
      const { error: upErr } = await createClient().storage.from("legal-docs").uploadToSignedUrl(prep.path, prep.token, file, { contentType: file.type || "application/octet-stream" });
      if (upErr) throw new Error("The upload failed. Try again.");
      setStep("Checking…");
      const res = await finalizeFile(container, id, prep.path, file.name, sha);
      if (!res.ok) throw new Error(res.error ?? "Could not record the file.");
      if (input.current) input.current.value = "";
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setStep(null);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <label className="text-xs font-medium text-muted-foreground">{label}</label>
      <input ref={input} type="file" accept={ACCEPT} disabled={!!step} onChange={(e) => e.target.files?.[0] && go(e.target.files[0])} className="text-sm" />
      {step && <span className="text-xs text-muted-foreground">{step}</span>}
      {error && <span role="alert" className="text-sm text-red-700">{error}</span>}
    </div>
  );
}

export function ShareFile({ fileId, requestId }: { fileId: string; requestId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        disabled={pending}
        className="text-xs underline"
        onClick={() => confirm("Share this file with the requester? They will be able to download it.") && start(async () => { const r = await shareFile(fileId, requestId); if (!r.ok) setMsg(r.error ?? "Could not share."); else router.refresh(); })}
      >
        Share with requester
      </button>
      {msg && <span className="text-xs text-red-700">{msg}</span>}
    </span>
  );
}
