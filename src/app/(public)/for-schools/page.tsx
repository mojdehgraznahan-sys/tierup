import type { Metadata } from "next";
import Link from "next/link";
import { Blueprint, PlusList, SiteShell, schoolsContactHref } from "@/components/site/site";
import { independentPathEnabled, parentConsentEnabled } from "@/server/policies/rules";
import "../site.css";

// For schools (public-site handoff, for-schools.html). Calmer tone; in person at school only, never online.

export const metadata: Metadata = {
  title: "For schools",
  description: "Peer tutoring your school can trust: in person at school, in spaces you approve, with teachers approving every tutor.",
};

const STAFF_SIGNUP = "/login?callbackUrl=/onboarding/staff";

const LOG = [
  { when: "Tue · 3:30", what: "Maya R. → Alex P. · Algebra II · Library", status: "Both checked in", done: true },
  { when: "Wed · Lunch", what: "Dev P. → Riley S. · Calculus · Learning commons", status: "Both checked in", done: true },
  { when: "Thu · 3:30", what: "Lena T. → Sam W. · Chemistry · Room 112", status: "Booked", done: false },
];

function Step({ n }: { n: number }) {
  return (
    <span className="n step-n" aria-hidden="true">
      {n}
    </span>
  );
}

export default function ForSchoolsPage() {
  const contact = schoolsContactHref();
  const features = [
    {
      title: "You choose the spaces",
      text: "Sessions happen in person at school only: the library, the learning commons, or classrooms you approve. During school hours, at lunch or after school.",
    },
    {
      title: "Teachers approve every tutor",
      // Decision P1: school-path consent only while PARENT_CONSENT is on.
      text: parentConsentEnabled()
        ? "A student tutor needs a teacher's OK for each subject, and a parent's consent if they're under 18. Approval can be revoked at any time."
        : "A student tutor needs a teacher's OK for each subject. Approval can be revoked at any time.",
    },
    {
      title: "Service hours you can sign off",
      text: "Both students check in when they meet, and the learner confirms the session happened. Then a teacher signs off the hours. Tutors can export their log.",
    },
  ];

  return (
    <SiteShell independent={independentPathEnabled()}>
      <section className="hero">
        <div>
          <span className="kick">For teachers and administrators</span>
          <h1>Peer tutoring your school can trust.</h1>
          <p className="sub">
            Your students tutor each other in person at school, in spaces you approve, during school hours. Teachers approve every tutor for each subject
            and sign off their service hours.
          </p>
          <div className="acts hero-acts">
            <a className="lpb b-gold" href={contact}>
              Bring TierUp to your school
            </a>
            <Link className="lpb b-line" href="#how">
              How it works
            </Link>
          </div>
        </div>
        <Blueprint className="slog" aria-label="Example session log">
          <div className="ex-head">
            <b className="slog-title">Session log</b>
            <span className="cap">Example</span>
          </div>
          {LOG.map((r, i) => (
            <div key={r.when} className={i === 0 ? "slog-row slog-first" : "slog-row"}>
              <span>{r.when}</span>
              <span>{r.what}</span>
              <span className={r.done ? "tg tg-g" : "tg tg-n"}>{r.status}</span>
            </div>
          ))}
        </Blueprint>
      </section>

      <section className="sec" id="how" aria-labelledby="sh">
        <h2 className="sec-h" id="sh">
          How it works at your school
        </h2>
        <div className="feat">
          {features.map((f, i) => (
            <Blueprint key={f.title} className="fcard">
              <Step n={i + 1} />
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </Blueprint>
          ))}
        </div>
      </section>

      <section className="sec" aria-labelledby="ss">
        <h2 className="sec-h" id="ss">
          What your staff can see
        </h2>
        <PlusList
          className="seelist"
          items={[
            { text: "Every chat between students. Chats filter out phone numbers and social handles." },
            { text: "A session log with where each session happened and when both students checked in." },
            { text: "Reports from students, with options to warn, pause a tutor or notify parents." },
          ]}
        />
      </section>

      <section className="cta" aria-labelledby="sc">
        <div>
          <h2 className="sec-h" id="sc">
            Free for your students.
          </h2>
          <p className="sec-sub">Tell us about your school and we&apos;ll set up your spaces and staff accounts.</p>
          {/* Not in the reference: the only way in for teachers at schools that already use TierUp. */}
          <p className="sec-sub">
            Already at a TierUp school? <Link href={STAFF_SIGNUP}>Sign up as staff</Link>.
          </p>
        </div>
        <a className="lpb b-gold" href={contact}>
          Talk to us
        </a>
      </section>
    </SiteShell>
  );
}
