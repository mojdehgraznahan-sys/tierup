import type { Metadata } from "next";
import { headers } from "next/headers";
import { PublicHeader } from "@/components/app/public-header";
import { Card } from "@/components/ui/primitives";
import { clientIp, consume } from "@/server/rate-limit";
import { verifyVolunteerLog } from "@/server/services/volunteer-log";

export const metadata: Metadata = { title: "Verify a volunteer log", robots: { index: false, follow: false } };

type Props = { params: Promise<{ code: string }> };

/**
 * Public check of a TierUp volunteer log (the code printed on the PDF). Shows only the tutor's name, the
 * period and the totals, never learner details (FEATURE_SPEC §3 rule 5). Rate-limited per IP so codes
 * can't be guessed by brute force.
 */
export default async function VerifyPage({ params }: Props) {
  const { code } = await params;
  const limit = await consume(`verify:${clientIp(await headers())}`, 30, 60 * 60 * 1000);
  const log = limit.ok ? await verifyVolunteerLog(decodeURIComponent(code)) : null;

  return (
    <main className="mx-auto w-full max-w-[1120px] px-4 pb-16 sm:px-6">
      <PublicHeader />
      <div className="mx-auto flex max-w-[560px] flex-col gap-6 pt-8">
        <div className="flex flex-col gap-2">
          <span className="kicker">Volunteer log check</span>
          <h1 className="text-[34px] sm:text-[40px]">{log ? "This log is genuine" : limit.ok ? "We can't find that log" : "Too many checks"}</h1>
        </div>
        {log ? (
          <Card className="gap-3 p-6">
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
              <dt className="muted">Tutor</dt>
              <dd className="m-0 font-semibold">{log.tutorName}</dd>
              <dt className="muted">Period</dt>
              <dd className="m-0">
                {log.periodStart} to {log.periodEnd}
              </dd>
              <dt className="muted">Total</dt>
              <dd className="m-0 font-semibold">
                {log.hoursText} hours · {log.sessionCount} session{log.sessionCount === 1 ? "" : "s"}
              </dd>
              <dt className="muted">Issued</dt>
              <dd className="m-0">{log.issued}</dd>
              <dt className="muted">Code</dt>
              <dd className="m-0 font-mono">{log.code}</dd>
            </dl>
            <p className="muted m-0 border-t border-divider pt-3 text-[13px]">
              Issued by TierUp. Each session was confirmed by the learner, or by both people&apos;s attendance. These are volunteer hours on TierUp&apos;s
              independent path. They aren&apos;t signed by a school.
            </p>
          </Card>
        ) : (
          <Card className="gap-2 p-6 text-sm">
            {limit.ok
              ? "Check the code on the PDF (it looks like TU-7KQ4-M9XW). Codes are case-insensitive."
              : "Please try again in an hour."}
          </Card>
        )}
      </div>
    </main>
  );
}
