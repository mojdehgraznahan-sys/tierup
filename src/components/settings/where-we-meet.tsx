"use client";

import { useState, useTransition } from "react";
import { saveWhereWeMeetAction } from "@/app/(app)/settings/actions";
import { LibraryPicker, type PickedLibrary } from "@/components/places/library-picker";
import { Button, Card } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";

type Meet = "online" | "in_person" | "both";

/**
 * Settings › Where & when, independent path (PLAN-nearby-libraries.md, decision 5): Online on Google Meet, in person
 * at a public library, or both, and the libraries, found with the nearby search.
 */
export function WhereWeMeetSection({ tutor, meet: initialMeet, libraries }: { tutor: boolean; meet: Meet; libraries: PickedLibrary[] }) {
  const flash = useToast();
  const [meet, setMeet] = useState<Meet>(initialMeet);
  const [ids, setIds] = useState(libraries.map((l) => l.id));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const save = () =>
    startTransition(async () => {
      setError(null);
      const r = await saveWhereWeMeetAction({ meet, libraryIds: ids });
      if (!r.ok) return setError(r.error);
      flash(r.toast);
    });

  return (
    <Card id="where-we-meet" kicker="Independent sessions: where we meet" className="gap-3.5">
      <div className="field">
        <span className="field-label" id="s-meet">
          How you meet
        </span>
        <div className="seg" role="radiogroup" aria-labelledby="s-meet">
          {(
            [
              ["online", "Online"],
              ["in_person", "In person"],
              ["both", "Both"],
            ] as const
          ).map(([v, l]) => (
            <label key={v} className="seg-opt">
              <input type="radio" name="s-meet" checked={meet === v} onChange={() => setMeet(v)} />
              {l}
            </label>
          ))}
        </div>
        <span className="muted text-[13px]">Online is on Google Meet. In person is at a public library, never at someone&apos;s home.</span>
      </div>
      {meet !== "online" && <LibraryPicker value={ids} onChange={setIds} initial={libraries} tutor={tutor} idPrefix="s-lib" />}
      {error && (
        <p role="alert" className="m-0 border border-accent-2-300 bg-accent-2-100 px-3 py-2 text-sm text-accent-2-800">
          {error}
        </p>
      )}
      <Button variant="primary" className="self-start" disabled={pending} onClick={save}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </Card>
  );
}
