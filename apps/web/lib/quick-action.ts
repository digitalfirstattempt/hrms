"use client";

import { QUICK_ACTION_PARAM } from "@fa/shared";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useListParams } from "@/lib/list-params";

/**
 * A module page opens its create form when the dashboard's quick action sent the user to `?new=1` (T-777):
 * the page's own form opens once and the key leaves the URL, so a reload or Back does not open it again.
 * `enabled` is whether the role may create here; otherwise the key is only dropped. Call it before any early return.
 */
export function useOpenCreateFromUrl(enabled: boolean, open: () => void) {
  const { searchParams, setParams } = useListParams();
  const asked = searchParams.get(QUICK_ACTION_PARAM) === "1";
  const handled = useRef(false);
  useEffect(() => {
    if (!asked) {
      handled.current = false;
      return;
    }
    if (handled.current) return;
    handled.current = true;
    if (enabled) open();
    setParams({ [QUICK_ACTION_PARAM]: null });
  });
}

/**
 * The same for a module whose create flow is a full page (T-2386, D-22386): `?new=1` is replaced by `href`
 * (`/requirements/new`), so Back returns to the page before the list; a role that may not create only loses the key.
 */
export function useCreatePageFromUrl(enabled: boolean, href: string) {
  const router = useRouter();
  const { searchParams, setParams } = useListParams();
  const asked = searchParams.get(QUICK_ACTION_PARAM) === "1";
  const handled = useRef(false);
  useEffect(() => {
    if (!asked) {
      handled.current = false;
      return;
    }
    if (handled.current) return;
    handled.current = true;
    if (enabled) router.replace(href);
    else setParams({ [QUICK_ACTION_PARAM]: null });
  });
}
