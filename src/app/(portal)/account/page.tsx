import { getMyNotificationPrefs } from "@/lib/notification-prefs";
import {
  getDelegatableUsers,
  getMyIncomingDelegations,
  getMyOutgoingDelegations,
} from "@/lib/delegation";
import { PushToggle } from "../emergency/_components/push-toggle";
import { NotificationPreferences } from "./_components/notification-preferences";
import { DelegationPanel } from "./_components/delegation-panel";
import { SignInMethods } from "./_components/sign-in-methods";

export default async function AccountPage() {
  const [prefs, users, outgoing, incoming] = await Promise.all([
    getMyNotificationPrefs(),
    getDelegatableUsers(),
    getMyOutgoingDelegations(),
    getMyIncomingDelegations(),
  ]);

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Account &amp; notifications</h1>
        <p className="text-muted-foreground">
          Control how you get in, and how and where the portal reaches you.
        </p>
      </div>

      <SignInMethods />

      <section className="space-y-1">
        <h2 className="text-lg font-semibold">Ethics &amp; policy declarations</h2>
        <p className="text-sm text-muted-foreground">Declare conflicts of interest, gifts or hospitality, and acknowledge company policies. Confidential to you and the ethics reviewers.</p>
        <a href="/account/declarations" className="text-sm underline">Open my declarations</a>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">This device</h2>
        <PushToggle />
        <p className="text-xs text-muted-foreground">
          Push must be turned on per device. Use the preferences below to choose which kinds of
          notifications you receive.
        </p>
      </section>

      <NotificationPreferences initial={prefs} />

      <DelegationPanel users={users} outgoing={outgoing} incoming={incoming} />
    </div>
  );
}
