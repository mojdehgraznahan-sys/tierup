"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkInAction } from "@/app/(app)/sessions/actions";
import { Button } from "@/components/ui/primitives";
import type { CheckInState } from "@/server/services/checkin";

/**
 * In person (SPEC §5): "I'm here: check in", open from 15 minutes before the start until the end, plus
 * who has checked in. Participants get the button; staff and parents only see the times.
 */
export function CheckInBox(props: {
  sessionId: string;
  state: CheckInState;
  learnerName: string;
  tutorName: string;
  /** When the server rendered the page, so the first client render matches. */
  renderedAt: number;
}) {
  const router = useRouter();
  const [now, setNow] = useState(props.renderedAt);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { state: s } = props;

  // The button opens on its own when the window starts, without a reload.
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const opens = Date.parse(s.opensAt);
  const closes = Date.parse(s.closesAt);
  const over = now >= closes;
  const missing = over ? "didn't check in" : "hasn't checked in yet";
  const mine = s.me ? s[s.me] : null;
  const other = s.me === "learner" ? { name: props.tutorName, at: s.tutor } : s.me === "tutor" ? { name: props.learnerName, at: s.learner } : null;

  const checkIn = () =>
    startTransition(async () => {
      setError(null);
      const result = await checkInAction(props.sessionId);
      if (!result.ok) setError(result.error);
      else router.refresh();
    });

  return (
    <div className="flex flex-col gap-1.5">
      {s.me &&
        (mine ? (
          <span className="text-sm font-semibold">✓ You checked in at {mine}</span>
        ) : over ? (
          <span className="muted text-[13px]">You didn&apos;t check in</span>
        ) : (
          <>
            <Button variant="secondary" className="w-full py-[9px]" disabled={now < opens || pending} onClick={checkIn}>
              {pending ? "Checking in…" : "I'm here: check in"}
            </Button>
            {now < opens && <span className="muted text-xs">Check-in opens 15 minutes before the start.</span>}
          </>
        ))}
      {other ? (
        <span className="muted text-[13px]">{other.at ? `${other.name} checked in at ${other.at}` : `${other.name} ${missing}`}</span>
      ) : (
        <>
          <span className="text-[13px]">{s.learner ? `${props.learnerName} checked in at ${s.learner}` : `${props.learnerName} ${missing}`}</span>
          <span className="text-[13px]">{s.tutor ? `${props.tutorName} checked in at ${s.tutor}` : `${props.tutorName} ${missing}`}</span>
        </>
      )}
      {s.flagged && <span className="text-xs text-accent-2-800">Only one of you checked in. If something went wrong, report a problem.</span>}
      {error && (
        <p role="alert" className="m-0 text-xs text-accent-2-800">
          {error}
        </p>
      )}
    </div>
  );
}
