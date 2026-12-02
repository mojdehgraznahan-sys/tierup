"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { savePayInstructionsAction } from "@/app/(app)/dashboard/setup/actions";
import { Button } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";

/** 18+ independent tutors: their own direct-payment instructions (under 18, the parent edits them from the consent link). */
export function InstructionsForm({ current }: { current: string }) {
  const router = useRouter();
  const flash = useToast();
  const [pending, startTransition] = useTransition();
  const [text, setText] = useState(current);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        startTransition(async () => {
          const result = await savePayInstructionsAction(text);
          if (!result.ok) return setError(result.error);
          flash(result.toast);
          router.refresh();
        });
      }}
    >
      <label htmlFor="pay-instructions" className="field-label">
        Payment instructions for direct payments
      </label>
      <textarea
        id="pay-instructions"
        className="input min-h-[64px]"
        maxLength={300}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="e.g. Venmo @your-name, Zelle, or cash at the session"
      />
      <span className="muted text-xs">Shared only with a learner&apos;s parent after a paid booking. Never shown on your profile or in chat.</span>
      {error && (
        <span role="alert" className="text-sm text-accent-2-800">
          {error}
        </span>
      )}
      <Button type="submit" variant="secondary" disabled={pending} className="self-start">
        {current ? "Update instructions" : "Save instructions"}
      </Button>
    </form>
  );
}
