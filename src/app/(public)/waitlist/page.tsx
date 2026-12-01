import type { Metadata } from "next";
import { Blueprint, SiteShell } from "@/components/site/site";
import { independentPathEnabled } from "@/server/policies/rules";
import { WaitlistForm } from "./form";
import "../site.css";

// "Your school not listed? Join the waitlist" (landing). Not in the handoff's page set, so it reuses its parts.

export const metadata: Metadata = { title: "Join the waitlist", description: "Tell us your school and we'll email you when it joins TierUp." };

export default function WaitlistPage() {
  const independent = independentPathEnabled();
  return (
    <SiteShell independent={independent}>
      <section className="hero">
        <div>
          <h1>Join the waitlist</h1>
          <p className="sub">Tell us your school. We&apos;ll email you when it joins TierUp.</p>
        </div>
      </section>
      <section className="sec" aria-label="Waitlist form">
        <Blueprint className="pcard pc-g wl-card">
          <WaitlistForm independent={independent} />
        </Blueprint>
      </section>
    </SiteShell>
  );
}
