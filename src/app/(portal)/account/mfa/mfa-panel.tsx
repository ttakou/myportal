"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

type Factor = { id: string; status: string; friendly_name?: string };

export function MfaPanel({ next }: { next: string }) {
  const router = useRouter();
  const [factor, setFactor] = useState<Factor | null>(null);
  const [enroll, setEnroll] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal?.currentLevel === "aal2") {
        setDone(true);
        setBusy(false);
        return;
      }
      const { data } = await supabase.auth.mfa.listFactors();
      const verified = (data?.totp ?? []).find((f) => f.status === "verified") as Factor | undefined;
      if (verified) setFactor(verified);
      setBusy(false);
    })();
  }, []);

  const startEnroll = async () => {
    setBusy(true);
    setMsg(null);
    const supabase = createClient();
    // Remove half-finished enrolments first, so a fresh QR code can be issued.
    const { data: list } = await supabase.auth.mfa.listFactors();
    for (const f of (list?.all ?? []) as Factor[]) if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)}` });
    setBusy(false);
    if (error || !data) return setMsg(error?.message ?? "Could not start the set-up.");
    setEnroll({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  };

  const verify = async () => {
    const factorId = enroll?.id ?? factor?.id;
    if (!factorId || !/^\d{6}$/.test(code.trim())) return setMsg("Enter the 6-digit code from your app.");
    setBusy(true);
    setMsg(null);
    const { error } = await createClient().auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
    setBusy(false);
    if (error) return setMsg("That code was not accepted. Check the time on your phone and try the current code.");
    setDone(true);
    router.push(next);
    router.refresh();
  };

  if (busy && !enroll && !factor) return <p className="text-sm text-muted-foreground">Checking…</p>;
  if (done)
    return (
      <div className="space-y-2 rounded-lg border bg-card p-4">
        <p className="text-sm font-medium text-green-800">✓ Verified for this session.</p>
        <Button type="button" onClick={() => { router.push(next); router.refresh(); }}>Continue</Button>
      </div>
    );

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4">
      {factor && !enroll ? (
        <p className="text-sm">Open your authenticator app and enter the current code for this portal.</p>
      ) : enroll ? (
        <div className="space-y-2 text-sm">
          <p>1. Scan this code with your authenticator app:</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={enroll.qr} alt="QR code for the authenticator app" className="h-44 w-44 rounded border bg-white p-2" />
          <p className="text-xs text-muted-foreground">Can&apos;t scan? Enter this key in the app: <span className="font-mono">{enroll.secret}</span></p>
          <p>2. Enter the 6-digit code the app shows:</p>
        </div>
      ) : (
        <div className="space-y-2 text-sm">
          <p>No authenticator is set up for your account yet.</p>
          <Button type="button" disabled={busy} onClick={startEnroll}>Set up my authenticator app</Button>
        </div>
      )}
      {(factor || enroll) && (
        <div className="flex flex-wrap items-center gap-2">
          <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="123456" className="w-32 rounded-md border bg-background px-3 py-2 text-center font-mono text-lg tracking-widest" />
          <Button type="button" disabled={busy} onClick={verify}>Verify</Button>
        </div>
      )}
      {msg && <p role="alert" className="text-sm text-red-700">{msg}</p>}
    </div>
  );
}
