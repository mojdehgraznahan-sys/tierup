import type { Path } from "@prisma/client";
import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";
import { Corners, Wordmark } from "@/components/ui/primitives";
import { SiteHeader, type SiteLink } from "./site-header";

// Public-site building blocks (landing, For schools, Pricing). Markup and class names follow the reference HTML in
// design_handoff_tierup/2026-11-30/tierup-landing-handoff; styles live in src/app/(public)/site.css (scoped to .lp).

/** The link-preview image (src/app/opengraph-image.tsx); listed explicitly because a page's own openGraph replaces it. */
export const OG_IMAGES = [{ url: "/opengraph-image", width: 1200, height: 630, alt: "TierUp: learn it from someone who just aced it" }];

/** Where the public pages send people. The handoff's /signup is our onboarding. */
export const SITE_HREF = {
  getHelp: "/onboarding?role=learner&path=school",
  tutorForHours: "/onboarding?role=tutor&path=school",
  findTutor: "/onboarding?role=learner&path=independent",
  tutorForPay: "/onboarding?role=tutor&path=independent",
  waitlist: "/waitlist",
  login: "/login",
} as const;

/** Where schools reach TierUp ("Talk to us"). SCHOOLS_CONTACT_EMAIL overrides it, for example on a preview. */
export const SCHOOLS_CONTACT_DEFAULT = "info@tieruplearning.org";

/** "Talk to us" on For schools: a mailto link to the schools contact address. */
export function schoolsContactHref(): string {
  const email = process.env.SCHOOLS_CONTACT_EMAIL?.trim() || SCHOOLS_CONTACT_DEFAULT;
  return `mailto:${email}?subject=${encodeURIComponent("TierUp for our school")}`;
}

function siteLinks(independent: boolean): SiteLink[] {
  return [
    { href: "/#how", label: "How it works" },
    { href: "/#parents", label: "For parents" },
    { href: "/for-schools", label: "For schools" },
    // Pricing only exists while the paid path is on (decision P5).
    ...(independent ? [{ href: "/pricing", label: "Pricing" }] : []),
  ];
}

export function SiteShell({ independent, children }: { independent: boolean; children: ReactNode }) {
  return (
    <div className="lp">
      <SiteHeader links={siteLinks(independent)} />
      <main>{children}</main>
      <footer className="ft">
        <Wordmark size="responsive" />
        <nav className="ft-nav" aria-label="Footer">
          <Link href="/for-schools">For schools</Link>
          {independent && <Link href="/pricing">Pricing</Link>}
          <Link href={SITE_HREF.login}>Log in</Link>
        </nav>
        <p className="ft-small">Peer tutoring for high schoolers in DC, Maryland and Virginia.</p>
      </footer>
    </div>
  );
}

export function Blueprint({ as: Tag = "div", className, children, ...rest }: { as?: "div" | "article"; className: string; children: ReactNode; "aria-label"?: string }) {
  return (
    <Tag className={clsx(className, "blueprint")} {...rest}>
      <Corners />
      {children}
    </Tag>
  );
}

type Action = { href: string; label: string };

/** A path's card: gold (school) or pink (independent), with its tag, title, body and two buttons. */
export function PathCard(p: { path: Path; tag: string; title: string; body: ReactNode; primary: Action; secondary: Action; note?: ReactNode; children?: ReactNode }) {
  const school = p.path === "school";
  return (
    <Blueprint as="article" className={clsx("pcard", school ? "pc-g" : "pc-p")}>
      <div className="pc-main">
        <span className="ptag">{p.tag}</span>
        <h3>{p.title}</h3>
        <p className="body">{p.body}</p>
      </div>
      {p.children}
      <div className="pc-cta">
        <div className="acts">
          <Link className={clsx("lpb", school ? "b-gold" : "b-pink")} href={p.primary.href}>
            {p.primary.label}
          </Link>
          <Link className={clsx("lpb", school ? "b-line-g" : "b-line-p")} href={p.secondary.href}>
            {p.secondary.label}
          </Link>
        </div>
        {p.note && <p className="small">{p.note}</p>}
      </div>
    </Blueprint>
  );
}

export const SUBJECTS = ["Algebra II", "Geometry", "Precalculus", "Calculus", "Biology", "AP Bio", "Chemistry", "Physics", "Spanish", "English", "U.S. History"];

/** Decorative subject chips; one row that scrolls sideways on phones (a focusable, labelled region). */
export function SubjectStrip() {
  return (
    <section className="subj" aria-labelledby="sj">
      <h2 className="mini" id="sj">
        Help for classes like
      </h2>
      <div className="chips" tabIndex={0} role="region" aria-label="Example subjects. Scrolls sideways on small screens.">
        {SUBJECTS.map((s) => (
          <span key={s} className="chip">
            {s}
          </span>
        ))}
      </div>
    </section>
  );
}

/** One path's "How it works" column: three numbered steps and a "Tutoring?" line. */
export function HowItWorksColumn({ path, steps, tutoring }: { path: Path; steps: string[]; tutoring: string }) {
  const school = path === "school";
  return (
    <Blueprint className={clsx("col", school ? "col-g" : "col-p")}>
      <span className={clsx("ptag", school ? "g" : "p")}>{school ? "School path" : "Independent path"}</span>
      <ol className="steps">
        {steps.map((s, i) => (
          <li key={s}>
            <span className="n" aria-hidden="true">
              {i + 1}
            </span>
            <span>{s}</span>
          </li>
        ))}
      </ol>
      <p className="tline">
        <b>Tutoring?</b> {tutoring}
      </p>
    </Blueprint>
  );
}

/** A "+" list (For parents, What your staff can see). Each item: a bold lead and the rest of the sentence. */
export function PlusList({ items, className = "plist" }: { items: { lead?: string; text: string }[]; className?: string }) {
  return (
    <ul className={className}>
      {items.map((it) => (
        <li key={it.lead ?? it.text}>
          <span>
            {it.lead && <b>{it.lead}</b>} {it.text}
          </span>
        </li>
      ))}
    </ul>
  );
}
