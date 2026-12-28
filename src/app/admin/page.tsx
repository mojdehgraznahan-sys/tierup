import Link from "next/link";
import { dismissWaitlistAction, markSchoolAddedAction, removeSafetyMemberAction, verifyStaffRequestAction } from "./actions";
import { AddSafetyMemberForm, AddSchoolForm, DomainEditor } from "@/components/admin/admin-forms";
import { safetyTeam } from "@/server/services/trust-safety";
import { ActionButton } from "@/components/staff/action-button";
import { Card, Tag } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/policies/session";
import { schoolsOverview, waitlist } from "@/server/services/admin";
import { timeAgo } from "@/lib/format";
import { waitingTutors } from "@/server/services/tutor-review";

type Props = { searchParams: Promise<{ tab?: string; q?: string }> };

export default async function AdminPage({ searchParams }: Props) {
  const admin = await requireAdmin();
  const { tab: raw, q } = await searchParams;
  const tab = raw === "schools" ? "schools" : raw === "safety" ? "safety" : "waitlist";
  const [list, tutorsWaiting] = await Promise.all([waitlist(admin), waitingTutors()]);
  const waitingCount = list.staff.length + list.students.length;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4 pt-8">
        <h1>TierUp admin</h1>
        <nav className="seg" aria-label="Admin sections">
          <Link href="/admin" className="seg-opt" aria-current={tab === "waitlist" ? "page" : undefined}>
            Waitlist{waitingCount ? ` (${waitingCount})` : ""}
          </Link>
          <Link href="/admin?tab=schools" className="seg-opt" aria-current={tab === "schools" ? "page" : undefined}>
            Schools
          </Link>
          <Link href="/admin?tab=safety" className="seg-opt" aria-current={tab === "safety" ? "page" : undefined}>
            Trust &amp; Safety{tutorsWaiting.length ? ` (${tutorsWaiting.length})` : ""}
          </Link>
        </nav>
      </div>
      {tab === "waitlist" && <Waitlist list={list} />}
      {tab === "schools" && <Schools admin={admin} q={q} />}
      {tab === "safety" && <SafetyTeam admin={admin} waiting={tutorsWaiting} />}
    </div>
  );
}

function Waitlist({ list }: { list: Awaited<ReturnType<typeof waitlist>> }) {
  return (
    <>
      <Card kicker="Teachers waiting for staff access" className="gap-0">
        {list.staff.length === 0 && <span className="muted text-sm">Nobody waiting.</span>}
        {list.staff.map((e) => (
          <div key={e.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-divider py-3 first-of-type:border-t-0">
            <div className="flex flex-col">
              <b className="text-sm">{e.email}</b>
              <span className="card-meta">
                {e.school?.name} · {timeAgo(e.createdAt)}
                {e.school?.staffEmailDomains.length ? ` · school already uses @${e.school.staffEmailDomains.join(", @")}` : ""}
              </span>
              {e.freeMail && <span className="text-xs text-accent-2-800">Personal email address: can&apos;t verify a domain from it. Ask the teacher to use their school email.</span>}
            </div>
            <div className="flex gap-2">
              {!e.freeMail && (
                <ActionButton
                  action={verifyStaffRequestAction.bind(null, e.id)}
                  variant="primary"
                  confirm={`Make @${e.domain} a staff domain for ${e.school?.name}? Anyone with an @${e.domain} address will be able to sign up as staff there. Only do this if you've confirmed the domain belongs to the school.`}
                >
                  Verify @{e.domain}
                </ActionButton>
              )}
              <ActionButton action={dismissWaitlistAction.bind(null, e.id)} variant="ghost">
                Dismiss
              </ActionButton>
            </div>
          </div>
        ))}
      </Card>

      <Card kicker="Students whose school isn't listed" className="gap-0">
        {list.students.length === 0 && <span className="muted text-sm">Nobody waiting.</span>}
        {list.students.map((e) => (
          <div key={e.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-divider py-3 first-of-type:border-t-0">
            <div className="flex flex-col">
              <b className="text-sm">{e.schoolName}</b>
              <span className="card-meta">
                {e.email} · {timeAgo(e.createdAt)}
              </span>
            </div>
            <div className="flex gap-2">
              <Link href={`/admin?tab=schools&q=${encodeURIComponent(e.schoolName)}`} className="btn btn-secondary">
                Find or add school
              </Link>
              <ActionButton action={markSchoolAddedAction.bind(null, e.id)}>Mark added</ActionButton>
              <ActionButton action={dismissWaitlistAction.bind(null, e.id)} variant="ghost">
                Dismiss
              </ActionButton>
            </div>
          </div>
        ))}
      </Card>
    </>
  );
}

async function Schools({ admin, q }: { admin: { email: string }; q?: string }) {
  const schools = await schoolsOverview(admin, q);
  return (
    <>
      <form className="flex gap-2" role="search">
        <input type="hidden" name="tab" value="schools" />
        <input name="q" aria-label="Search schools" className="input max-w-sm" placeholder="Search schools" defaultValue={q} />
        <button type="submit" className="btn btn-secondary">
          Search
        </button>
      </form>
      <div className="overflow-x-auto">
        <table className="table min-w-[860px]">
          <thead>
            <tr>
              <th>School</th>
              <th>Status</th>
              <th>Staff</th>
              <th>Students</th>
              <th>Waiting</th>
              <th>Staff email domains</th>
            </tr>
          </thead>
          <tbody>
            {schools.map((s) => (
              <tr key={s.id}>
                <td>
                  {s.name} <span className="muted text-xs">· {s.state}</span> {s.isDemo && <Tag tone="neutral">Demo</Tag>}
                </td>
                <td>
                  <Tag tone={s.active ? "accent" : "neutral"}>{s.active ? "Open" : "Not open"}</Tag>
                </td>
                <td>{s.staff}</td>
                <td>{s.students}</td>
                <td>{s.waiting || ""}</td>
                <td>
                  <DomainEditor schoolId={s.id} schoolName={s.name} domains={s.domains} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {schools.length === 0 && <p className="muted m-0">No schools match &ldquo;{q}&rdquo;.</p>}
      <AddSchoolForm defaultName={schools.length === 0 ? q : ""} />
    </>
  );
}

/** TierUp's Trust & Safety team: moderates the independent (paid) path. Admins add and remove members. */
async function SafetyTeam({ admin, waiting }: { admin: { email: string }; waiting: Awaited<ReturnType<typeof waitingTutors>> }) {
  const team = await safetyTeam(admin);
  return (
    <>
      <Card kicker="Tutors waiting for TierUp approval" className="gap-0">
        {waiting.length === 0 && <p className="muted m-0 py-2 text-sm">Nobody waiting.</p>}
        {waiting.map((t) => (
          <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-2.5 first-of-type:border-t-0">
            <div className="flex flex-col">
              <b className="text-sm">{t.name}</b>
              <span className="card-meta">
                {[t.area, `waiting ${t.waiting}`].filter(Boolean).join(" · ")}
                {t.needsConsent ? " · also waiting for a parent's consent" : ""}
              </span>
            </div>
          </div>
        ))}
        {waiting.length > 0 && (
          <p className="muted m-0 pt-3 text-[13px]">
            {team.length === 0
              ? "Nobody is on the Trust & Safety team yet, so nobody can approve them. Add someone below."
              : "A Trust & Safety team member approves them at /safety, in the New tutors tab."}{" "}
            You get an email when a tutor starts waiting, and a daily reminder while anyone is.
          </p>
        )}
      </Card>
      <Card kicker="Trust & Safety team" className="gap-0">
        {team.length === 0 && <p className="muted m-0 py-2 text-sm">Nobody yet.</p>}
        {team.map((m) => (
          <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-2.5 first-of-type:border-t-0">
            <span className="text-sm">{m.email}</span>
            <ActionButton action={removeSafetyMemberAction.bind(null, m.id)} variant="ghost" className="text-xs" confirm={`Remove ${m.email} from Trust & Safety?`}>
              Remove
            </ActionButton>
          </div>
        ))}
        <p className="muted m-0 pt-3 text-[13px]">
          They see independent-path chats, sessions, refund reviews and reports at /safety, and nothing from the school path.
        </p>
      </Card>
      <AddSafetyMemberForm />
    </>
  );
}
