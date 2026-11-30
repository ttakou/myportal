"use client";

import { useState } from "react";
import { Loader2, LogIn, LogOut, MapPin } from "lucide-react";
import { useStatusTransition } from "@/components/activity";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { MyAttendance } from "@/types/staff-attendance";
import { selfCheckIn, selfCheckOut } from "@/app/(portal)/visitors/staff-actions";

type Coords = { lat: number; lng: number } | null;

/** Best-effort geolocation; resolves null if denied/unavailable within `timeout`. */
function getLocation(timeout = 10000): Promise<Coords> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout, maximumAge: 30000 },
    );
  });
}

function time(ts: string | null): string {
  return ts ? new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
}

/**
 * Self check-in, on every user's home page.
 *
 * "I'm in" reads the browser's location and the server checks the distance to
 * the base before recording it. The first press is also what asks for location
 * permission, after which the silent check-in in the app layout keeps working
 * on its own. The gate's record (security) shows here too, and anyone on site
 * can check out. While the portal is open it also checks them out on its own
 * once they are clearly away from the base (see AutoAttendance).
 */
export function SelfCheckIn({ initial }: { initial: MyAttendance }) {
  const [pending, startTransition] = useStatusTransition("Saving…");
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  function checkIn() {
    setError(null);
    setLocating(true);
    void (async () => {
      const coords = await getLocation();
      setLocating(false);
      // Remember that location was granted, so the silent check-in can run
      // even on browsers without the Permissions API (Safari / iOS).
      if (coords) {
        try {
          localStorage.setItem("geo-granted", "1");
        } catch {
          /* ignore */
        }
      }
      startTransition(async () => {
        const res = await selfCheckIn(coords);
        if (!res.ok) setError(res.error ?? "Couldn't check you in.");
      });
    })();
  }

  function checkOut() {
    setError(null);
    startTransition(async () => {
      const res = await selfCheckOut();
      if (!res.ok) setError(res.error ?? "Couldn't check you out.");
    });
  }

  const busy = pending || locating;
  const onSite = initial.status === "on_site";
  const via = initial.check_in_method === "guard" ? "recorded at the gate" : "from your check-in";

  return (
    <section className="rounded-lg border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span
            className={cn(
              "flex h-10 w-10 items-center justify-center rounded-md",
              onSite ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
            )}
          >
            <MapPin className="h-5 w-5" />
          </span>
          <div>
            <h2 className="font-medium">{onSite ? "You're on site" : "Check in to site"}</h2>
            <p className="text-sm text-muted-foreground">
              {onSite
                ? `Since ${time(initial.check_in_at)}, ${via}.`
                : initial.status === "left"
                  ? initial.auto_checked_out
                    ? `Checked out automatically at ${time(initial.check_out_at)} when you left the base. You’re checked in again when you’re back.`
                    : `You checked out at ${time(initial.check_out_at)}. Tap “I’m in” to check in again.`
                  : "Tap “I’m in” when you’re at the base — location must be on."}
            </p>
          </div>
        </div>
        {onSite ? (
          <Button variant="outline" disabled={busy} onClick={checkOut}>
            <LogOut className="h-4 w-4" /> Check out
          </Button>
        ) : (
          <Button disabled={busy} onClick={checkIn}>
            {locating ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
            {locating ? "Locating…" : "I’m in"}
          </Button>
        )}
      </div>
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
    </section>
  );
}
