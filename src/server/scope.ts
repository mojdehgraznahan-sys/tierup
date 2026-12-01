import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import type { Path } from "@prisma/client";
import { db } from "@/server/db";
import { independentPathEnabled } from "@/server/policies/rules";
import type { CurrentUser } from "@/server/policies/session";
import { MODE_COOKIE, resolveMode, type Mode } from "@/components/app/mode";
import { PATH_COOKIE, heldPaths, resolveActivePath } from "@/lib/active-path";

/**
 * The active path for this request (SPEC §1). Every list, search, session, request and dashboard
 * is filtered by `path`; pages pass it to the service functions, which take it as an argument.
 *
 * - Students: the header's Path switch (cookie), clamped to the paths they hold for their current mode.
 * - School staff: always "school", for their own school only.
 * - Trust & Safety: always "independent".
 */
export type PathScope = {
  path: Path;
  /** Paths the user holds for the current mode (the switch offers to add the others). */
  held: Path[];
  mode: Mode;
  /** Students only, and only when the independent path is on: show the Path switch. */
  switchable: boolean;
};

export const requirePathScope = cache(async (user: CurrentUser): Promise<PathScope> => {
  const jar = await cookies();
  const mode = resolveMode(user.roles, jar.get(MODE_COOKIE)?.value);
  if (mode === "staff") return { path: "school", held: ["school"], mode, switchable: false };
  if (mode === "safety") return { path: "independent", held: ["independent"], mode, switchable: false };
  const profiles = await db.pathProfile.findMany({ where: { userId: user.id }, select: { role: true, path: true } });
  const held = heldPaths(profiles, mode);
  const enabled = independentPathEnabled();
  return {
    path: resolveActivePath(held, jar.get(PATH_COOKIE)?.value, enabled),
    held: enabled ? held : held.filter((p) => p === "school"),
    mode,
    switchable: enabled,
  };
});

export const PATH_COOKIE_OPTIONS = { path: "/", sameSite: "lax" as const, httpOnly: true, maxAge: 60 * 60 * 24 * 365 };
