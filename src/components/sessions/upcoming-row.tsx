import Link from "next/link";
import { SessionAction } from "@/components/sessions/session-action";
import { Tag } from "@/components/ui/primitives";
import { sessionListTag } from "@/lib/format";
import type { UpcomingSession } from "@/server/services/sessions";

type Row = Omit<UpcomingSession, "learnerName"> & { otherName: string };

/**
 * One upcoming session on Home or a dashboard (SPEC §6), on both paths: "Algebra II · Thu Dec 3 · Lunch", a
 * place tag (At school / Library / Online), who and where, the price on the independent path, and the
 * Join Meet or Check in button.
 */
export function UpcomingRow({ s, renderedAt, titleClass = "h text-lg" }: { s: Row; renderedAt: number; titleClass?: string }) {
  return (
    <div className="flex flex-col gap-1.5 border-t border-divider py-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <Link href={`/sessions/${s.threadId}`} className={`${titleClass} text-ink no-underline hover:text-accent-700`}>
          {s.subjectName} · {s.when}
        </Link>
        <Tag tone="neutral">{sessionListTag(s)}</Tag>
      </div>
      <div className="muted flex items-center justify-between gap-2 text-[13px]">
        <span>
          with {s.otherName} · {s.locationKind === "school_space" ? `${s.where}, at school` : s.where}
          {s.priceText ? ` · ${s.priceText}` : ""}
        </span>
        <SessionAction
          sessionId={s.id}
          meetUrl={s.meetUrl}
          startsAt={s.startsAt.toISOString()}
          durationMin={s.durationMin}
          checkIn={s.checkIn}
          renderedAt={renderedAt}
        />
      </div>
    </div>
  );
}
