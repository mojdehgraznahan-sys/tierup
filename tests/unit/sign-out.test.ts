import { beforeEach, describe, expect, it, vi } from "vitest";

// Sign-out (Exit and the account menu): the server action clears the mode and path cookies and only redirects
// within the site; the browser side clears every saved onboarding draft.

const deleted: string[] = [];
const signOut = vi.fn<(opts: { redirectTo: string }) => Promise<void>>(async () => {});
vi.mock("next/headers", () => ({ cookies: async () => ({ delete: (name: string) => void deleted.push(name) }) }));
vi.mock("@/auth", () => ({ signOut: (opts: { redirectTo: string }) => signOut(opts) }));

import { signOutAction } from "@/app/(app)/actions";
import { MODE_COOKIE } from "@/components/app/mode";
import { PATH_COOKIE } from "@/lib/active-path";
import { clearOnboardingDrafts, draftKeyFor } from "@/lib/onboarding-draft";

const form = (redirectTo?: string) => {
  const f = new FormData();
  if (redirectTo !== undefined) f.set("redirectTo", redirectTo);
  return f;
};

describe("signOutAction", () => {
  beforeEach(() => {
    deleted.length = 0;
    signOut.mockClear();
  });

  it("clears the mode and path cookies and lands on the home page", async () => {
    await signOutAction();
    expect(deleted.sort()).toEqual([MODE_COOKIE, PATH_COOKIE].sort());
    expect(signOut).toHaveBeenCalledWith({ redirectTo: "/" });
  });

  it("lands on a path on this site when the form asks for one", async () => {
    await signOutAction(form("/for-schools"));
    expect(signOut).toHaveBeenCalledWith({ redirectTo: "/for-schools" });
  });

  it.each(["https://evil.test", "//evil.test", "/\\evil.test", ""])("ignores %j as a destination", async (to) => {
    await signOutAction(form(to));
    expect(signOut).toHaveBeenCalledWith({ redirectTo: "/" });
  });
});

describe("clearOnboardingDrafts", () => {
  function memoryStorage(entries: Record<string, string>): Storage {
    const m = new Map(Object.entries(entries));
    return {
      get length() {
        return m.size;
      },
      key: (i) => [...m.keys()][i] ?? null,
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => void m.set(k, v),
      removeItem: (k) => void m.delete(k),
      clear: () => m.clear(),
    };
  }

  it("removes every onboarding draft and nothing else", () => {
    const s = memoryStorage({ [draftKeyFor("A@School.test")]: "{}", [draftKeyFor("b@gmail.com")]: "{}", "other-key": "keep" });
    clearOnboardingDrafts(s);
    expect(s.length).toBe(1);
    expect(s.getItem("other-key")).toBe("keep");
  });

  it("keys drafts by lowercased email", () => {
    expect(draftKeyFor("A@School.test")).toBe("tierup-onboarding:a@school.test");
  });

  it("does nothing without storage", () => {
    expect(() => clearOnboardingDrafts(undefined)).not.toThrow();
  });
});
