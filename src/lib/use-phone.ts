"use client";

import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 639px)";

/** True on phone-width screens (below Tailwind's `sm`). Always false on the server and the first render. */
export function usePhone(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(QUERY);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(QUERY).matches,
    () => false,
  );
}
