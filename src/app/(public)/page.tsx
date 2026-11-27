import Link from "next/link";
import { ButtonLink, Card, Wordmark } from "@/components/ui/primitives";
import { independentPathEnabled, parentConsentEnabled } from "@/server/policies/rules";
import { dollars, feeConfig } from "@/server/policies/independent";

const steps = () => [
  {
    n: "01",
    title: "Sign up with your school",
    body: parentConsentEnabled() ? "A parent gives consent for students under 18." : "Pick your school and the classes you want help with or can teach.",
  },
  { n: "02", title: "Match by subject", body: "Only teacher-approved tutors show up." },
  { n: "03", title: "Meet in person or online", body: "Every online session gets its own one-time Meet link." },
];

export default function LandingPage() {
  if (independentPathEnabled()) return <TwoPathLanding />;
  return (
    <main className="mx-auto w-full max-w-[1120px] px-4 pb-16 sm:px-6">
      <header className="flex items-center justify-between py-[18px]">
        <Wordmark />
        <nav className="flex items-center gap-[18px]">
          <Link href="/for-schools">For schools</Link>
          <ButtonLink href="/login">Log in</ButtonLink>
        </nav>
      </header>

      <section className="flex max-w-[640px] flex-col gap-3.5 pt-12 pb-10 sm:pt-[72px]">
        <span className="kicker text-sm">Team Up, TierUp</span>
        <h1 className="text-[44px] leading-none sm:text-[64px]">Learn it from someone who just aced it.</h1>
        <p className="muted m-0 text-lg text-pretty">
          Students tutoring students, approved by your teachers. Meet in the library or online on a private, one-time
          Google Meet.
        </p>
      </section>

      <section className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-6">
        <Card blueprint kicker="I need help" className="gap-2.5 p-6">
          <div className="card-title text-[28px]">Find a tutor</div>
          <p className="m-0 flex-1 text-sm opacity-80">
            Browse, post a request, or let us match you by subject and schedule.
          </p>
          <ButtonLink href="/onboarding?role=learner" variant="primary" size="lg" blueprint className="self-start">
            Get help →
          </ButtonLink>
        </Card>
        <Card blueprint kicker="I want to tutor" className="gap-2.5 p-6">
          <div className="card-title text-[28px]">Earn service hours</div>
          <p className="m-0 flex-1 text-sm opacity-80">
            Teach a subject you got an A in. Your teachers sign off on your hours.
          </p>
          <ButtonLink href="/onboarding?role=tutor" size="lg" className="self-start">
            Become a tutor →
          </ButtonLink>
        </Card>
      </section>

      <section className="mt-12 grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-6 border-t border-divider pt-12">
        {steps().map((s) => (
          <div key={s.n} className="flex flex-col gap-1">
            <span className="kicker">{s.n}</span>
            <b className="h text-xl">{s.title}</b>
            <span className="muted text-sm">{s.body}</span>
          </div>
        ))}
      </section>
    </main>
  );
}

/** Screen 2c: the hero offers both paths, so independent users never hit a school search. */
function TwoPathLanding() {
  const from = dollars(feeConfig().minRateCents);
  return (
    <main className="mx-auto w-full max-w-[1120px] px-4 pb-16 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3 py-[18px]">
        <Wordmark />
        <nav className="flex flex-wrap items-center gap-x-[18px] gap-y-2">
          <Link href="#how-it-works">How it works</Link>
          <Link href="/for-schools">For schools</Link>
          <Link href="/pricing">Pricing</Link>
          <ButtonLink href="/login">Log in</ButtonLink>
        </nav>
      </header>

      <section className="flex max-w-[640px] flex-col gap-3.5 pt-12 pb-10 sm:pt-[72px]">
        <span className="kicker text-sm">Team Up, TierUp</span>
        <h1 className="text-[44px] leading-none sm:text-[64px]">Learn it from someone who just aced it.</h1>
        <p className="muted m-0 text-lg text-pretty">
          Free peer tutoring through your school, or paid one-on-one sessions with independent student tutors.
        </p>
      </section>

      <section className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-6">
        <Card blueprint kicker="School" className="gap-2.5 p-6">
          <div className="card-title text-[28px]">My school uses TierUp</div>
          <p className="m-0 flex-1 text-sm opacity-80">Find your school and get teacher-approved help for free, or tutor and earn service hours.</p>
          <ButtonLink href="/onboarding?path=school" variant="primary" size="lg" blueprint className="self-start">
            Find my school →
          </ButtonLink>
        </Card>
        <Card kicker="Independent" className="gap-2.5 border-accent-2-300 p-6">
          <div className="card-title text-[28px]">Go independent</div>
          <p className="m-0 flex-1 text-sm opacity-80">
            Tutors from {from}/hr on Google Meet. Or tutor and get paid.
          </p>
          <div className="flex flex-wrap gap-2">
            <ButtonLink href="/onboarding?role=learner&path=independent" variant="primary" size="lg">
              Find a tutor
            </ButtonLink>
            <ButtonLink href="/onboarding?role=tutor&path=independent" size="lg">
              Tutor for pay
            </ButtonLink>
          </div>
        </Card>
      </section>

      <section id="how-it-works" className="mt-12 grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-6 border-t border-divider pt-12">
        <div className="flex flex-col gap-1">
          <span className="kicker">School path</span>
          <b className="h text-xl">Approved by your teachers</b>
          <span className="muted text-sm">Free sessions in approved school spaces or online. School staff can see every chat, and tutors earn service hours.</span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="kicker text-accent-2-700">Independent path</span>
          <b className="h text-xl">ID-checked, paid, online</b>
          <span className="muted text-sm">No school needed. Tutors set their own rate, learners pay at booking, and every session runs on a one-time Google Meet.</span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="kicker">Both paths</span>
          <b className="h text-xl">Safety built in</b>
          <span className="muted text-sm">Parent consent for under-18s, a report button everywhere, and someone watching: school staff, or TierUp&apos;s safety team.</span>
        </div>
      </section>
    </main>
  );
}
