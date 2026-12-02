import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PathTutorCard } from "@/components/discovery/path-tutor-card";
import { PriceBreakdown } from "@/components/site/price-breakdown";
import { HowItWorksColumn, PathCard, SubjectStrip } from "@/components/site/site";
import { Wordmark } from "@/components/ui/primitives";
import "../../(public)/site.css";

// Every public-site component in both path colours (public-site handoff, prompt 2). Development only.

export const metadata: Metadata = { title: "Components", robots: { index: false } };

export default function ComponentsPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const action = (label: string) => ({ href: "#", label });
  return (
    <div className="lp">
      <main className="sec">
        <h1 className="sec-h">Components</h1>

        <h2 className="mini dev-h">Logo</h2>
        <div className="dev-row">
          <Wordmark size="sm" />
          <Wordmark size="md" />
          <Wordmark size="sm" tagline={false} />
        </div>

        <h2 className="mini dev-h">Buttons</h2>
        <div className="acts">
          {["b-gold", "b-pink", "b-line", "b-line-g", "b-line-p"].map((c) => (
            <a key={c} href="#" className={`lpb ${c}`}>
              {c}
            </a>
          ))}
        </div>

        <h2 className="mini dev-h">Path cards</h2>
        <div className="pgrid">
          <PathCard path="school" tag="School path · Free" title="Through your school" body="Gold card." primary={action("Primary")} secondary={action("Secondary")} note="A small note." />
          <PathCard path="independent" tag="Independent path · Free or paid" title="On your own" body="Pink card." primary={action("Primary")} secondary={action("Secondary")} note="A small note." />
        </div>
      </main>
      <SubjectStrip />
      <section className="sec">
        <h2 className="mini dev-h">Tutor cards (shared with the app)</h2>
        <div className="tgrid">
          <PathTutorCard tutor={{ path: "school", name: "Maya R.", meta: "12th grade · Lincoln HS", price: "Free", headline: "I'll make Algebra make sense.", subjects: ["Algebra II", "Precalculus"], format: "At school" }} />
          <PathTutorCard tutor={{ path: "independent", name: "Arun K.", meta: "College freshman · Oakton, VA", price: "$18/hr", headline: "Physics and calc, explained like a friend would.", subjects: ["Physics", "Calculus"], format: "Online + library", href: "#" }} />
        </div>
        <h2 className="mini dev-h">How it works</h2>
        <div className="cols">
          <HowItWorksColumn path="school" steps={["One", "Two", "Three"]} tutoring="School tutoring line." />
          <HowItWorksColumn path="independent" steps={["One", "Two", "Three"]} tutoring="Independent tutoring line." />
        </div>
        <h2 className="mini dev-h">Price breakdown</h2>
        <div className="pc-p dev-narrow">
          <PriceBreakdown rateCents={2000} minutes={60} />
          <PriceBreakdown rateCents={2000} minutes={30} />
        </div>
      </section>
    </div>
  );
}
