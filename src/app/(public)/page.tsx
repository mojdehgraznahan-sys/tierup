import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { PathTutorCard, type PathTutorCardData } from "@/components/discovery/path-tutor-card";
import { HowItWorksColumn, OG_IMAGES, PathCard, PlusList, SITE_HREF, SiteShell, SubjectStrip } from "@/components/site/site";
import { dollars, feeConfig } from "@/server/policies/independent";
import { independentPathEnabled, parentConsentEnabled } from "@/server/policies/rules";
import "./site.css";

// The landing page (public-site handoff, index.html = variant A, index-school-only.html = variant B).
// One page: INDEPENDENT_PATH=on shows both paths (A); off, only the school path (B), with the layout closed up.

const DESCRIPTION =
  "Peer tutoring for high schoolers in the DMV. Free through your school, or independent tutors (free volunteers or paid) online or at a public library.";

export function generateMetadata(): Metadata {
  const description = independentPathEnabled() ? DESCRIPTION : "Peer tutoring for high schoolers in the DMV. Free through your school, in person at school.";
  return {
    title: { absolute: "TierUp: learn it from someone who just aced it" },
    description,
    openGraph: { title: "TierUp: learn it from someone who just aced it", description, type: "website", siteName: "TierUp", images: OG_IMAGES },
    twitter: { card: "summary_large_image", images: OG_IMAGES.map((i) => i.url) },
  };
}

const EXAMPLES: Record<"maya" | "arun" | "rosa" | "priya", PathTutorCardData> = {
  maya: {
    path: "school", name: "Maya R.", meta: "12th grade · Lincoln HS", price: "Free", headline: "I'll make Algebra make sense.",
    subjects: ["Algebra II", "Precalculus", "Physics"], format: "At school",
  },
  arun: {
    path: "independent", name: "Arun K.", meta: "College freshman · Oakton, VA", price: "$18/hr", headline: "Physics and calc, explained like a friend would.",
    subjects: ["Physics", "Calculus", "Algebra II"], format: "Online + library",
  },
  rosa: {
    path: "independent", name: "Rosa L.", meta: "12th grade · Fairfax, VA", price: "Free", headline: "Conversación first, grammar second.",
    subjects: ["Spanish", "Biology"], format: "Online", offerTag: "Volunteer",
  },
  priya: {
    path: "school", name: "Priya S.", meta: "12th grade · Lincoln HS", price: "Free", headline: "AP Bio, one diagram at a time.",
    subjects: ["Biology", "AP Bio", "Spanish"], format: "At school",
  },
};

export default function LandingPage() {
  const independent = independentPathEnabled();
  const schoolConsent = parentConsentEnabled();
  const examples = independent ? [EXAMPLES.maya, EXAMPLES.arun, EXAMPLES.rosa] : [EXAMPLES.maya, EXAMPLES.priya];

  // Decision P1: consent is required on the independent path; on the school path only while PARENT_CONSENT is on.
  const parents = independent
    ? [
        schoolConsent
          ? { lead: "Parent consent.", text: "Every student under 18 needs a parent's consent." }
          : { lead: "Parent consent.", text: "On the independent path, every student under 18 needs a parent's consent." },
        { lead: "Public places only.", text: "School spaces, or public libraries and Google Meet. Never someone's home." },
        {
          lead: "Someone's watching.",
          text: "School staff on the school path, TierUp's Trust & Safety team on the independent path. Chats filter out phone numbers and social handles, and there's a Report button everywhere.",
        },
        {
          lead: "You approve payments.",
          text: `On the independent path, a parent approves each paid booking for learners under 18. Paid tutors are paid through TierUp, or directly between families${
            feeConfig().bookingFeeCents ? ` with a ${dollars(feeConfig().bookingFeeCents)} TierUp booking fee` : ""
          }. Sessions with volunteer tutors are free.`,
        },
      ]
    : [
        schoolConsent
          ? { lead: "Parent consent.", text: "Every student under 18 needs a parent's consent." }
          : { lead: "Teachers approve every tutor.", text: "A teacher signs off each tutor for each subject before they can be booked." },
        { lead: "At school only.", text: "Sessions happen in approved school spaces, at lunch or after school. Never someone's home." },
        { lead: "Someone's watching.", text: "Your school's staff can see chats. Chats filter out phone numbers and social handles, and there's a Report button everywhere." },
        { lead: "It's free.", text: "There's nothing to pay. Tutors earn service hours, signed off by a teacher." },
      ];

  return (
    <SiteShell independent={independent}>
      <section className="hero">
        <div>
          <h1>Learn it from someone who just aced it.</h1>
          <p className="sub">Stuck on Algebra II the night before a test? Get help from a student who took it last year, not another lecture.</p>
        </div>
        <div className="decor" aria-hidden="true">
          <div className="nt nt1">
            <span>Thursday · 10:48 pm</span>
            <b>Test tomorrow. Still lost on factoring.</b>
          </div>
          <div className="nt nt2">
            <span>Bio · due Friday</span>
            <b>Lab report. Where does the ATP even come from?</b>
          </div>
          <div className="nt nt3">
            <span>Spanish III</span>
            <b>Essay in the past tense. Which past tense?</b>
          </div>
        </div>
      </section>

      <section className="sec paths" aria-labelledby="ph">
        <h2 className="sec-h" id="ph">
          How do you want to TierUp?
        </h2>
        <div className={clsx("pgrid", !independent && "one")}>
          <PathCard
            path="school"
            tag="School path · Free"
            title="Through your school"
            body="Meet a tutor from your school in the library, at lunch or after school. Free, and every tutor is approved by a teacher."
            primary={{ href: SITE_HREF.getHelp, label: "Get help" }}
            secondary={{ href: SITE_HREF.tutorForHours, label: "Tutor for service hours" }}
            note={
              <>
                Your school not listed? <Link href={SITE_HREF.waitlist}>Join the waitlist</Link>
                {independent ? (
                  <>
                    , or <Link href={SITE_HREF.findTutor}>go independent</Link>.
                  </>
                ) : (
                  "."
                )}
              </>
            }
          />
          {independent && (
            <PathCard
              path="independent"
              tag="Independent path · Free or paid"
              title="On your own"
              body="No school sign-up needed. Meet online on Google Meet or at a public library near you. Tutors are ID-checked. Some volunteer for free, others set their own rate."
              primary={{ href: SITE_HREF.findTutor, label: "Find a tutor" }}
              secondary={{ href: SITE_HREF.tutorForPay, label: "Become a tutor" }}
              note={`Volunteer tutors are free. Paid tutors from ${dollars(feeConfig().minRateCents)}/hr.`}
            />
          )}
        </div>
      </section>

      <SubjectStrip />

      <section className="sec" aria-labelledby="ex">
        <div className="ex-head">
          <h2 className="sec-h" id="ex">
            See who you&apos;d meet
          </h2>
          <span className="cap">Example tutors</span>
        </div>
        <div className={clsx("tgrid", !independent && "two")}>
          {examples.map((t) => (
            <PathTutorCard key={t.name} tutor={t} label="Example tutor card" />
          ))}
        </div>
      </section>

      <section className="sec" id="how" aria-labelledby="hw">
        <h2 className="sec-h" id="hw">
          How it works
        </h2>
        <div className={clsx("cols", !independent && "one")}>
          <HowItWorksColumn
            path="school"
            steps={["Pick your school and your classes", "Choose a tutor from your school", "Meet in the library at lunch or after school"]}
            tutoring="Get a teacher's OK for each subject and earn service hours."
          />
          {independent && (
            <HowItWorksColumn
              path="independent"
              steps={["Tell us what you need help with", "Pick a volunteer, or a paid tutor and pay when you book", "Meet on Google Meet or at your local library"]}
              tutoring="Verify your ID and start as a volunteer. Want a summer tutoring job? Add an hourly rate, paid directly or through Stripe."
            />
          )}
        </div>
      </section>

      <section className="par" id="parents" aria-labelledby="pa">
        <h2 className="sec-h" id="pa">
          For parents
        </h2>
        <p className="sec-sub">The short version of how TierUp keeps students safe.</p>
        <PlusList items={parents} />
      </section>
    </SiteShell>
  );
}
