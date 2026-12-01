"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkInAction } from "@/app/(app)/sessions/actions";
import { useToast } from "@/components/ui/toast";
import type { CheckInState } from "@/server/services/checkin";

const MIN = 60000;

/**
 * The one button on an upcoming-session row (SPEC §6): "Join Meet" for online sessions (live from 10 minutes
 * before the start), or "Check in" for in-person ones (live from 15 minutes before).
 */
export function SessionAction(props: {
  sessionId: string;
  meetUrl: string | null;
  startsAt: string;
  durationMin: number;
  checkIn: CheckInState | null;
  /** When the server rendered the page, so the first client render matches. */
  renderedAt: number;
}) {
  const router = useRouter();
  const flash = useToast();
  const [now, setNow] = useState(props.renderedAt);
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const start = Date.parse(props.startsAt);
  const end = start + props.durationMin * MIN;

  if (props.meetUrl) {
    const open = now >= start - 10 * MIN && now < end;
    return open ? (
      <a href={props.meetUrl} target="_blank" rel="noreferrer" className="btn btn-primary">
        Join Meet
      </a>
    ) : (
      <span className="btn btn-primary" aria-disabled="true" title="The Meet link opens 10 minutes before the session">
        Join Meet
      </span>
    );
  }

  const c = props.checkIn;
  if (!c?.me) return null;
  if (c[c.me]) {
    return (
      <span className="btn btn-secondary" aria-disabled="true">
        ✓ Checked in
      </span>
    );
  }
  const open = now >= Date.parse(c.opensAt) && now < Date.parse(c.closesAt);
  return (
    <button
      type="button"
      className="btn btn-primary"
      disabled={!open || pending}
      title={open ? undefined : "Check-in opens 15 minutes before the start"}
      onClick={() =>
        startTransition(async () => {
          const result = await checkInAction(props.sessionId);
          if (!result.ok) flash(result.error);
          else {
            flash("Checked in");
            router.refresh();
          }
        })
      }
    >
      {pending ? "Checking in…" : "Check in"}
    </button>
  );
}
