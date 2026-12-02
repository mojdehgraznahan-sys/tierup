import Link from "next/link";
import { ButtonLink, Card } from "@/components/ui/primitives";
import { timeAgo } from "@/lib/format";
import { MessageButton } from "./message-button";

export type ResponseData = { id: string; tutorId: string; tutorName: string; message: string; createdAt: Date; rateCents?: number | null; volunteer?: boolean };

/** A tutor's reply to a request: Accept & book / Message / Profile. */
export function ResponseCard({
  response,
  subjectId,
  requestId,
  path = "school",
}: {
  response: ResponseData;
  subjectId: string;
  requestId: string;
  path?: "school" | "independent";
}) {
  const independent = path === "independent";
  const bookHref = independent
    ? `/tutors/${response.tutorId}/book?path=independent&subject=${subjectId}`
    : `/tutors/${response.tutorId}/book?subject=${subjectId}&request=${requestId}`;
  return (
    <Card className="gap-1.5 p-3">
      <div className="flex justify-between gap-2">
        <b>
          {response.tutorName}
          {response.volunteer && response.rateCents ? (
            <span className="muted font-normal"> · Free or ${response.rateCents / 100}/hr</span>
          ) : response.volunteer ? (
            <span className="muted font-normal"> · Volunteer</span>
          ) : response.rateCents ? (
            <span className="muted font-normal"> · ${response.rateCents / 100}/hr</span>
          ) : null}
        </b>
        <span className="card-meta">{timeAgo(response.createdAt)}</span>
      </div>
      <span className="text-sm">&ldquo;{response.message}&rdquo;</span>
      <div className="flex flex-wrap gap-2">
        <ButtonLink href={bookHref} variant="primary">
          Accept &amp; book
        </ButtonLink>
        <MessageButton tutorId={response.tutorId} subjectId={subjectId} seedResponseId={response.id} path={independent ? "independent" : undefined} />
        <Link href={`/tutors/${response.tutorId}?subject=${subjectId}`} className="btn btn-ghost">
          Profile
        </Link>
      </div>
    </Card>
  );
}
