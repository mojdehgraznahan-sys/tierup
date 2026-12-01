"use client";

import type { Path } from "@prisma/client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveProfileAction } from "@/app/(app)/dashboard/actions";
import { ProfileBuilder, type ProfileDraft } from "@/components/onboarding/profile-builder";
import { Button } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";

/** The builder plus a Save button, for Dashboard › Edit profile. */
export function ProfileEditor(props: {
  path: Path;
  initial: ProfileDraft;
  schoolLine: string;
  subjects: string[];
  priceLabel?: string;
  formatLabel?: string;
  pendingTag?: string;
}) {
  const router = useRouter();
  const flash = useToast();
  const [value, setValue] = useState(props.initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function save() {
    setError(null);
    start(async () => {
      const r = await saveProfileAction({ ...value, locationText: props.path === "independent" ? value.locationText : undefined });
      if (!r.ok) return setError(r.error);
      flash(r.toast);
      router.push("/dashboard");
    });
  }

  return (
    <>
      <ProfileBuilder
        path={props.path}
        value={value}
        onChange={(v) => {
          setError(null);
          setValue(v);
        }}
        schoolLine={props.schoolLine}
        subjects={props.subjects}
        priceLabel={props.priceLabel}
        formatLabel={props.formatLabel}
        pendingTag={props.pendingTag}
      />
      {error && (
        <p role="alert" className="m-0 border border-accent-2-300 bg-accent-2-100 px-3 py-2 text-sm text-accent-2-800">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button variant="primary" onClick={save} disabled={pending}>
          {pending ? "Saving…" : "Save profile"}
        </Button>
        <Button variant="ghost" onClick={() => router.push("/dashboard")} disabled={pending}>
          Cancel
        </Button>
      </div>
    </>
  );
}
