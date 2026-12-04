import { MfaPanel } from "./mfa-panel";

type SP = Promise<Record<string, string | undefined>>;

/** Second factor (authenticator app) for accounts whose role requires it — e.g. MyLegal external counsel. */
export default async function MfaPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const next = sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//") ? sp.next : "/dashboard";
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Two-step verification</h1>
        <p className="text-sm text-muted-foreground">
          Part of your access requires a second step: a 6-digit code from an authenticator app (Microsoft Authenticator, Google Authenticator…). Set it up once; afterwards you only type the code when asked.
        </p>
      </div>
      <MfaPanel next={next} />
    </div>
  );
}
