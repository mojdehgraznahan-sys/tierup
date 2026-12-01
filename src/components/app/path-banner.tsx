import type { Path } from "@prisma/client";
import clsx from "clsx";
import { pathBanner } from "@/lib/active-path";

/** The thin strip under the header that says which path is active: gold for school, pink for independent. */
export function PathBanner({ path, schoolName }: { path: Path; schoolName?: string | null }) {
  const { title, text } = pathBanner(path, schoolName);
  return (
    <div
      role="note"
      aria-label="Active path"
      className={clsx(
        "flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-[7px] text-xs sm:px-6",
        path === "school" ? "bg-accent-100 text-accent-800" : "bg-accent-2-100 text-accent-2-800",
      )}
    >
      <b className="text-[11px] tracking-[.06em] uppercase">{title}</b>
      <span>{text}</span>
    </div>
  );
}
