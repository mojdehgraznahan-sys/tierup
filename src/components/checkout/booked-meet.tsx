import Link from "next/link";
import { ReportButton } from "@/components/discovery/report-button";
import { CopyButton } from "@/components/ui/copy-button";
import { Card } from "@/components/ui/primitives";
import { googleCalendarUrl } from "@/server/services/independent-sessions";
import { joinWindow } from "@/lib/format";

/** Screen 2i: the Meet link front and center, with calendar, receipt and report. */
export function BookedMeet(props: {
  meetUrl: string | null;
  startsAt: Date;
  durationMin: number;
  title: string;
  receiptUrl: string | null;
  threadId: string;
  tutorId: string;
}) {
  const join = joinWindow(props.startsAt, props.durationMin);
  return (
    <Card className="gap-3 p-5">
      <span className="kicker">Google Meet</span>
      {props.meetUrl ? (
        <>
          <code className="font-mono text-[15px] break-all">{props.meetUrl.replace(/^https?:\/\//, "")}</code>
          {join.open ? (
            <a href={props.meetUrl} target="_blank" rel="noreferrer" className="btn btn-primary w-full py-[10px]">
              Join Meet
            </a>
          ) : (
            <span className="btn btn-primary w-full py-[10px]" aria-disabled="true">
              {join.ended ? "Session ended" : "Join Meet"}
            </span>
          )}
          <span className="muted text-xs">{join.ended ? "This link has expired." : "Opens 10 min before start · single-use · expires when the session ends"}</span>
          {!join.ended && <CopyButton text={props.meetUrl} />}
        </>
      ) : (
        <p className="m-0 text-sm">We&apos;re setting up your private Meet link. It&apos;ll show here and arrive by email in a few minutes.</p>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-2 border-t border-divider pt-3 text-[13px]">
        {props.meetUrl && (
          <a href={googleCalendarUrl({ title: props.title, startsAt: props.startsAt, durationMin: props.durationMin, meetUrl: props.meetUrl })} target="_blank" rel="noreferrer">
            Add to Google Calendar
          </a>
        )}
        {props.receiptUrl && (
          <a href={props.receiptUrl} target="_blank" rel="noreferrer">
            Receipt
          </a>
        )}
        <Link href={`/sessions/${props.threadId}`}>Go to session &amp; chat</Link>
        <ReportButton againstUserId={props.tutorId} threadId={props.threadId} className="text-[13px] text-neutral-700" />
      </div>
    </Card>
  );
}
