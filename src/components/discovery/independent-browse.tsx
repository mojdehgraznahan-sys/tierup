import Link from "next/link";
import { Avatar, Card, Tag } from "@/components/ui/primitives";
import type { IndependentCard } from "@/server/services/independent-booking";
import { ratingText } from "@/lib/format";

type Filters = { subjectId?: string; min?: string; max?: string; evenings: boolean; weekends: boolean; sort: string };

/** Screen 2g's filter column. A plain GET form, so filters are shareable URLs and work without JS. */
export function IndependentFilters({ subjects, f }: { subjects: { id: string; name: string }[]; f: Filters }) {
  return (
    <form method="get" action="/find" className="flex flex-col gap-4">
      <input type="hidden" name="path" value="independent" />
      <label className="field">
        <span className="field-label">Subject</span>
        <select name="subject" className="input" defaultValue={f.subjectId ?? ""}>
          <option value="">All subjects</option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className="field-label mb-1.5">Price per hour</legend>
        <div className="flex items-center gap-2">
          <input name="min" aria-label="Minimum $ per hour" inputMode="numeric" className="input w-[72px]" placeholder="$10" defaultValue={f.min} />
          <span className="muted">–</span>
          <input name="max" aria-label="Maximum $ per hour" inputMode="numeric" className="input w-[72px]" placeholder="$150" defaultValue={f.max} />
        </div>
      </fieldset>
      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className="field-label mb-1.5">When</legend>
        <label className="radio">
          <input type="checkbox" name="evenings" value="1" defaultChecked={f.evenings} />
          <span className="dot" />
          Evenings
        </label>
        <label className="radio">
          <input type="checkbox" name="weekends" value="1" defaultChecked={f.weekends} />
          <span className="dot" />
          Weekends
        </label>
      </fieldset>
      <label className="field">
        <span className="field-label">Sort</span>
        <select name="sort" className="input" defaultValue={f.sort}>
          <option value="price">Price</option>
          <option value="soonest">Soonest</option>
          <option value="rating">Rating</option>
        </select>
      </label>
      <button type="submit" className="btn btn-primary self-start">
        Apply
      </button>
    </form>
  );
}

const perHour = (cents: number) => `$${cents / 100}/hr`;

/** Screen 2g's card: rate and "Google Meet" in place of "Teacher-approved". */
export function IndependentTutorCard({ tutor, subjectId }: { tutor: IndependentCard; subjectId?: string }) {
  return (
    <Link
      href={`/tutors/${tutor.id}?path=independent${subjectId ? `&subject=${subjectId}` : ""}`}
      className="card gap-2.5 p-4 text-ink no-underline hover:bg-ink/[.03] hover:text-ink"
    >
      <div className="flex items-center gap-3">
        <Avatar name={tutor.name} size={42} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="card-title">{tutor.name}</span>
          <span className="card-meta">{[tutor.level, tutor.place].filter(Boolean).join(" · ")}</span>
        </div>
        <b className="h text-lg whitespace-nowrap">{perHour(tutor.rateCents)}</b>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Tag tone="accent-2">ID-verified</Tag>
        <Tag tone="neutral">{tutor.rating ? ratingText(tutor.rating) : "New"}</Tag>
      </div>
      <span className="muted text-[13px]">{tutor.next ? `Next: ${tutor.next.label} · Google Meet` : "No open times in the next two weeks"}</span>
    </Link>
  );
}

export function IndependentResults({ tutors, subjectName, subjectId }: { tutors: IndependentCard[]; subjectName?: string; subjectId?: string }) {
  return (
    <div className="flex flex-col gap-3">
      <b>
        {tutors.length} independent tutor{tutors.length === 1 ? "" : "s"}
        {subjectName ? ` · ${subjectName}` : ""}
      </b>
      {tutors.length === 0 ? (
        <Card className="border-dashed p-6 text-sm">
          <span className="muted">No independent tutors match these filters yet. Try a wider price range or another subject.</span>
        </Card>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-4">
          {tutors.map((t) => (
            <IndependentTutorCard key={t.id} tutor={t} subjectId={subjectId} />
          ))}
        </div>
      )}
      <p className="muted m-0 text-[13px]">
        Independent tutors meet online only. The first 15 minutes of a first session can be refunded if it&apos;s not a fit.
      </p>
    </div>
  );
}
