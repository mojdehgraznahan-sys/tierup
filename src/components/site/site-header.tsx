"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Wordmark } from "@/components/ui/primitives";

export type SiteLink = { href: string; label: string };

/**
 * Public-site header (landing, For schools, Pricing). Phones: logo, Log in and a Menu button that opens the
 * links below the bar (aria-expanded kept in sync; closes on Escape and on a link). From 760px: the links inline.
 */
export function SiteHeader({ links }: { links: SiteLink[] }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <header className="lp-hd">
        <Wordmark size="responsive" />
        <nav className="lp-nav" aria-label="Main">
          {links.map((l) => (
            <Link key={l.href} href={l.href}>
              {l.label}
            </Link>
          ))}
        </nav>
        <Link className="lpb b-line login" href="/login">
          Log in
        </Link>
        <button ref={button} type="button" className="menu-btn" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen((o) => !o)}>
          <span className="bars" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {open ? "Close" : "Menu"}
        </button>
      </header>
      <nav className="mnav" id={menuId} aria-label="Menu" hidden={!open}>
        {links.map((l) => (
          <Link key={l.href} href={l.href} onClick={() => setOpen(false)}>
            {l.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
