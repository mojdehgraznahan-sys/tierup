import { PathTutorCard } from "@/components/discovery/path-tutor-card";
import { formatLabel } from "@/server/policies/discoverability";
import type { TutorCard as TutorCardData } from "@/server/services/discovery";

// School-path tutor cards, drawn with the shared card (public-site handoff): gold, "Free", "Teacher-approved".

function cardData(tutor: TutorCardData, subjectId?: string) {
  const inPersonOnly = tutor.formats.length === 1 && tutor.formats[0] === "in_person";
  return {
    path: "school" as const,
    name: tutor.name,
    meta: [tutor.grade, tutor.schoolName].filter(Boolean).join(" · "),
    price: "Free",
    headline: tutor.headline,
    subjects: tutor.subjects.map((s) => s.name),
    // In person at school only, unless SCHOOL_ONLINE is on.
    format: inPersonOnly ? "At school" : formatLabel(tutor.formats),
    rating: tutor.rating,
    href: `/tutors/${tutor.id}${subjectId ? `?subject=${subjectId}` : ""}`,
  };
}

/** Browse result card. */
export function TutorCard({ tutor, subjectId }: { tutor: TutorCardData; subjectId?: string }) {
  return <PathTutorCard tutor={cardData(tutor, subjectId)} />;
}

/** "Tutors for your classes" on Home: the same card. */
export function TutorMiniCard({ tutor }: { tutor: TutorCardData }) {
  return <PathTutorCard tutor={cardData(tutor)} />;
}
