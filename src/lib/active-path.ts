import type { Path } from "@prisma/client";

// The active path (SPEC §1): the app shows one path at a time, picked with the header's Path switch.
// Pure rules, safe for client components; the server side is src/server/scope.ts.

export const PATH_COOKIE = "tierup-path";

export const PATH_LABEL: Record<Path, string> = { school: "School", independent: "Independent" };

/**
 * The paths a user holds for one role. Accounts from before the two paths have no PathProfile rows
 * and are on the school path.
 */
export function heldPaths(profiles: readonly { role: string; path: Path }[], role: "learner" | "tutor"): Path[] {
  const held = profiles.filter((p) => p.role === role).map((p) => p.path);
  if (!profiles.length) return ["school"];
  // School first, so it's the default for people who hold both.
  return (["school", "independent"] as const).filter((p) => held.includes(p));
}

/** The cookie's path if the user holds it, else the first path they hold. Never a path they don't hold. */
export function resolveActivePath(held: readonly Path[], cookie: string | undefined, independentEnabled: boolean): Path {
  const allowed = independentEnabled ? held : held.filter((p) => p === "school");
  if (!allowed.length) return "school";
  return allowed.find((p) => p === cookie) ?? allowed[0]!;
}

/** The thin banner under the header (prototype): which path is active and what that means. */
export function pathBanner(path: Path, schoolName?: string | null): { title: string; text: string } {
  return path === "school"
    ? {
        title: schoolName ? `School path · ${schoolName}` : "School path",
        text: "Free · in person at school · teacher-approved tutors · tutors earn service hours",
      }
    : {
        title: "Independent path",
        text: "Free volunteers or paid tutors (directly or through TierUp) · online on Google Meet or in person at a public library · ID-verified tutors",
      };
}

/**
 * Where to land after switching paths. Pages that show one record of the old path (a tutor, a
 * session, a checkout) go back to their section; list pages stay where they are.
 */
export function landingAfterSwitch(pathname: string, home: string): string {
  const section = `/${pathname.split("/")[1] ?? ""}`;
  if (["/tutors", "/booked", "/checkout"].includes(section)) return home;
  if (section === "/sessions" || section === "/dashboard") return section;
  return ["/home", "/find", "/settings"].includes(section) ? section : home;
}
