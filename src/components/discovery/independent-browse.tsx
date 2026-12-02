import { PathTutorCard } from "@/components/discovery/path-tutor-card";
import { Card } from "@/components/ui/primitives";
import type { IndependentCard } from "@/server/services/independent-booking";
import { independentFormatLabel } from "@/lib/tutor-profile";

type Filters = { subjectId?: string; min?: string; max?: string; free?: boolean; evenings: boolean; weekends: boolean; sort: string; meet: string };

/** Screen 2g's filter column. A plain GET form, so filters are shareable URLs and work without JS. */
export function IndependentFilters({ subjects, f }: { subjects: { id: string; name: string }[]; f: Filters }) {
  return (
    <form method="get" action="/find" className="flex flex-col gap-4">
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
        <legend className="field-label mb-1.5">How you meet</legend>
        {(
          [
            ["any", "Any"],
            ["online", "Online"],
            ["library", "At a library"],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="radio">
            <input type="radio" name="meet" value={value} defaultChecked={f.meet === value} />
            <span className="dot" />
            {label}
          </label>
        ))}
      </fieldset>
      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className="field-label mb-1.5">Price per hour</legend>
        <div className="flex items-center gap-2">
          <input name="min" aria-label="Minimum $ per hour" inputMode="numeric" className="input w-[72px]" placeholder="$10" defaultValue={f.min} />
          <span className="muted">–</span>
          <input name="max" aria-label="Maximum $ per hour" inputMode="numeric" className="input w-[72px]" placeholder="$150" defaultValue={f.max} />
        </div>
        <label className="radio">
          <input type="checkbox" name="free" value="1" defaultChecked={f.free} />
          <span className="dot" />
          Free (volunteers) only
        </label>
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

/** Screen 2g's card, drawn with the shared card: pink, "Free", "$X/hr" or "Free or $X/hr", "ID-verified" and how they meet. */
export function IndependentTutorCard({ tutor, subjectId }: { tutor: IndependentCard; subjectId?: string }) {
  return (
    <PathTutorCard
      tutor={{
        path: "independent",
        name: tutor.name,
        meta: [tutor.level, tutor.place].filter(Boolean).join(" · "),
        price: tutor.priceText,
        offerTag: tutor.volunteer ? (tutor.paidRateCents !== null ? "Volunteer + paid" : "Volunteer") : undefined,
        headline: tutor.headline,
        subjects: tutor.subjects.map((s) => s.name),
        format: independentFormatLabel(tutor.formats),
        rating: tutor.rating,
        note: tutor.next ? `Next open: ${tutor.next.label}` : "No open times in the next two weeks",
        href: `/tutors/${tutor.id}${subjectId ? `?subject=${subjectId}` : ""}`,
      }}
    />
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
        Independent tutors are ID-verified. Some volunteer for free, others charge a rate. They meet online on Google Meet or in person at a public
        library. With a paid tutor, the first 15 minutes of a first session can be refunded if it&apos;s not a fit.
      </p>
    </div>
  );
}
