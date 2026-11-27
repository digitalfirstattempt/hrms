"use client";

import { useEffect } from "react";

/**
 * While `active` (a form holds typed text not saved yet), closing the tab, reloading or following an outside link asks
 * the browser's own "Leave site?" question (T-2386b). In-app links are guarded by the page's confirm dialog instead.
 */
export function useBeforeUnload(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const ask = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [active]);
}
