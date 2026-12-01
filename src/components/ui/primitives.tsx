import clsx from "clsx";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

/** The four "+" registration marks of a blueprint frame. Parent needs `.blueprint`. */
export function Corners() {
  return (
    <>
      <i className="corner tl" aria-hidden />
      <i className="corner tr" aria-hidden />
      <i className="corner bl" aria-hidden />
      <i className="corner br" aria-hidden />
    </>
  );
}

type CardProps = ComponentProps<"div"> & { blueprint?: boolean; kicker?: ReactNode };

/** Hairline card. `blueprint` adds corner marks; `kicker` renders the pink sub-label. */
export function Card({ blueprint, kicker, className, children, ...rest }: CardProps) {
  return (
    <div className={clsx("card", blueprint && "blueprint", className)} {...rest}>
      {blueprint && <Corners />}
      {kicker && <div className="kicker">{kicker}</div>}
      {children}
    </div>
  );
}

type Variant = "primary" | "secondary" | "ghost";
const variantClass = (v: Variant) => `btn-${v}`;

export function Button({
  variant = "secondary",
  size,
  blueprint,
  className,
  children,
  ...rest
}: ComponentProps<"button"> & { variant?: Variant; size?: "lg"; blueprint?: boolean }) {
  return (
    <button
      className={clsx("btn", variantClass(variant), size === "lg" && "btn-lg", blueprint && "blueprint", className)}
      {...rest}
    >
      {children}
      {blueprint && <Corners />}
    </button>
  );
}

export function ButtonLink({
  variant = "secondary",
  size,
  blueprint,
  className,
  children,
  ...rest
}: ComponentProps<typeof Link> & { variant?: Variant; size?: "lg"; blueprint?: boolean }) {
  return (
    <Link
      className={clsx("btn", variantClass(variant), size === "lg" && "btn-lg", blueprint && "blueprint", className)}
      {...rest}
    >
      {children}
      {blueprint && <Corners />}
    </Link>
  );
}

export function Tag({
  tone = "neutral",
  className,
  ...rest
}: ComponentProps<"span"> & { tone?: "accent" | "accent-2" | "neutral" | "outline" }) {
  return <span className={clsx("tag", `tag-${tone}`, className)} {...rest} />;
}

export function Avatar({ name, size = 38, src }: { name?: string | null; size?: number; src?: string | null }) {
  return (
    <div className="avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }} aria-hidden>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" width={size} height={size} />
      ) : (
        initials(name)
      )}
    </div>
  );
}

export function initials(name?: string | null) {
  if (!name) return "";
  return name
    .replace(/\./g, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

export function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
    </div>
  );
}

/**
 * The Climber mark (public-site SPEC §2): an ink staircase with a student (pink) on top and a tutor (gold)
 * one step behind. Keep in sync with src/app/icon.svg.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden focusable="false">
      <path d="M4 58 H18 V44 H32 V30 H46 V16 H60" fill="none" stroke="var(--color-ink)" strokeWidth="7" />
      <circle cx="53" cy="6" r="5" fill="var(--color-accent-2)" />
      <circle cx="39" cy="20" r="5" fill="var(--color-accent)" />
    </svg>
  );
}

/**
 * The logo: Climber mark + "Tier" (ink) "Up" (pink) in Barlow Condensed, with "TEAM UP, TIERUP" underneath.
 * Sizes: sm (34px mark), md (44px), or responsive (sm on phones, md from 760px, as on the public site).
 * `slogan` is kept for older callers; the tagline now always shows unless `tagline={false}`.
 */
export function Wordmark({
  href = "/",
  size = "sm",
  tagline = true,
}: {
  slogan?: boolean;
  href?: string;
  size?: "sm" | "md" | "responsive";
  tagline?: boolean;
}) {
  const md = size === "md";
  const r = size === "responsive";
  return (
    // No aria-label: the accessible name must contain the visible text (WCAG 2.5.3), so "home" is added for screen readers only.
    <Link href={href} className={clsx("flex flex-none items-center gap-2 leading-none text-ink no-underline hover:text-ink", (md || r) && "min-[760px]:gap-2.5", md && "gap-2.5")}>
      <LogoMark className={clsx("block flex-none", md ? "h-11 w-11" : "h-[34px] w-[34px]", r && "min-[760px]:h-11 min-[760px]:w-11")} />
      <span className="flex flex-col">
        <b className={clsx("font-[family-name:var(--font-wordmark)] leading-[.95] font-bold tracking-[.01em]", md ? "text-[34px]" : "text-[27px]", r && "min-[760px]:text-[34px]")}>
          Tier<span className="text-accent-2">Up</span>
          <span className="sr-only">, home</span>
        </b>
        {tagline && (
          <small className={clsx("mt-1 whitespace-nowrap text-[8.5px] leading-none tracking-[.14em] uppercase", md && "mt-[5px] text-[10.5px]", r && "min-[760px]:mt-[5px] min-[760px]:text-[10.5px]")}>
            Team Up, TierUp
          </small>
        )}
      </span>
    </Link>
  );
}
