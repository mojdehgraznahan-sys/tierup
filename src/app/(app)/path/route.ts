import { NextResponse, type NextRequest } from "next/server";
import { PATH_COOKIE } from "@/lib/active-path";
import { getCurrentUser, safeCallbackPath } from "@/server/policies/session";
import { PATH_COOKIE_OPTIONS, requirePathScope } from "@/server/scope";

/**
 * GET /path?to=independent&next=/sessions/abc — switch the active path, then go on.
 * For links that land on the other path: old `?path=` / `?view=` URLs, and a session on the
 * path that isn't active. A path the user doesn't hold is ignored (they land on `next` unchanged).
 */
export async function GET(req: NextRequest) {
  const next = safeCallbackPath(req.nextUrl.searchParams.get("next")) ?? "/";
  const to = req.nextUrl.searchParams.get("to");
  const res = NextResponse.redirect(new URL(next, req.nextUrl.origin));
  const user = await getCurrentUser();
  if (!user || (to !== "school" && to !== "independent")) return res;
  const scope = await requirePathScope(user);
  if (scope.switchable && scope.held.includes(to)) res.cookies.set(PATH_COOKIE, to, PATH_COOKIE_OPTIONS);
  return res;
}
