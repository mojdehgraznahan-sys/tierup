import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { HowItWorksColumn, OG_IMAGES, PathCard, PlusList, SITE_HREF, SiteShell, SubjectStrip } from "@/components/site/site";
import { independentPathEnabled, parentConsentEnabled } from "@/server/policies/rules";
import "./site.css";

// The landing page (public-site handoff, index.html = variant A, index-school-only.html = variant B).
// One page: INDEPENDENT_PATH=on shows both paths (A); off, only the school path (B), with the layout closed up.

const DESCRIPTION =
  "Peer tutoring for high schoolers in the DMV, by students who just took the class. Through your school, or with an independent student tutor online or at a public library.";

export function generateMetadata(): Metadata {
  const description = independentPathEnabled() ? DESCRIPTION : "Peer tutoring for high schoolers in the DMV. Free through your school, in person at school.";
  return {
    title: { absolute: "TierUp: learn it from someone who just aced it" },
    description,
    openGraph: { title: "TierUp: learn it from someone who just aced it", description, type: "website", siteName: "TierUp", images: OG_IMAGES },
    twitter: { card: "summary_large_image", images: OG_IMAGES.map((i) => i.url) },
  };
}

export default function LandingPage() {
  const independent = independentPathEnabled();
  const schoolConsent = parentConsentEnabled();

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
          lead: "You're in the loop.",
          text: "Sessions with volunteer tutors are free. If a tutor charges, a parent approves each booking first for learners under 18.",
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
              tag="Independent path · Online or library"
              title="On your own"
              body="No school sign-up needed. Meet online on Google Meet or at a public library near you. Every tutor is approved by TierUp."
              primary={{ href: SITE_HREF.findTutor, label: "Find a tutor" }}
              secondary={{ href: SITE_HREF.tutorForPay, label: "Become a tutor" }}
              note={
                <>
                  Volunteer tutors are free. Some tutors charge; see <Link href="/pricing">Pricing</Link>.
                </>
              }
            />
          )}
        </div>
      </section>

      <SubjectStrip />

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
              steps={["Tell us what you need help with", "Pick a student tutor who gets the class", "Meet on Google Meet or at your local library"]}
              tutoring="Verify your ID and volunteer to help other students. You can add an hourly rate later if you want to."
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
