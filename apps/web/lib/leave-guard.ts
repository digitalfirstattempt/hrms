"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useBeforeUnload } from "@/lib/before-unload";

/** What the guard reads of a click; a DOM `MouseEvent` fits. */
type ClickLike = Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "defaultPrevented" | "target">;

/**
 * The in-app address a click would leave this page for, or `null` when the click is not the guard's to take: not a
 * plain left click, not on a link, a link that opens elsewhere (`target`, `download`), another origin (the browser's
 * own "Leave site?" covers it) or the page that is already open (a hash link).
 */
export function guardedHref(event: ClickLike, here: Pick<Location, "href" | "origin" | "pathname" | "search">): string | null {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  const target = anchor.getAttribute("target");
  if ((target !== null && target !== "" && target !== "_self") || anchor.hasAttribute("download")) return null;
  let url: URL;
  try {
    url = new URL(anchor.getAttribute("href") ?? "", here.href);
  } catch {
    return null;
  }
  if (url.origin !== here.origin) return null;
  if (url.pathname === here.pathname && url.search === here.search) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Where the person asked to go while the form was dirty: an in-app address, or back in the browser's history. */
type Leaving = { href: string } | { back: true };

/** The dirty form on screen, for code that navigates without a link. One wizard is open at a time. */
let openGuard: ((href: string) => void) | null = null;

/**
 * For navigation that is not a link click (the command menu, a notification): `true` when a dirty form took the
 * request and now asks first, so the caller must not navigate; `false` when the caller should go ahead.
 */
export function leaveBlocked(href: string): boolean {
  if (!openGuard) return false;
  openGuard(href);
  return true;
}

/**
 * The one leave guard of a full-page form (T-2395): while `dirty`, nothing leaves the page without the page's discard
 * `ConfirmDialog`. It takes
 * - a click on any in-app link (sidebar, top bar, breadcrumb, a link in the page), with a capture listener on `window`
 *   that cancels the click before the router sees it (`next/link` skips a cancelled click);
 * - navigation by code, through `leaveBlocked` (the command menu, the notification bell);
 * - the browser's Back: a history entry for the same address is added once the form is dirty, so Back lands on it,
 *   the page stays and the dialog opens;
 * - closing or reloading the tab, through `useBeforeUnload`.
 *
 * `leave(href)` is for the page's own Cancel and back link (asks only while dirty). `go(href)` leaves without asking,
 * for after a save. Spread `dialog` into the page's `ConfirmDialog`; Discard goes where the person asked.
 */
export function useLeaveGuard(dirty: boolean) {
  const router = useRouter();
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  // True once the guard added its history entry; it stays there, so it is added once per page.
  const armed = useRef(false);
  // True while the guard itself moves through history, so its own Back is not asked about.
  const passing = useRef(false);
  useBeforeUnload(dirty);

  useEffect(() => {
    if (!dirty) return;
    if (!armed.current) {
      armed.current = true;
      window.history.pushState(null, "", window.location.href);
    }
    const onClick = (event: MouseEvent) => {
      const href = guardedHref(event, window.location);
      if (href === null) return;
      event.preventDefault();
      setLeaving({ href });
    };
    const onPopState = () => {
      if (passing.current) return;
      // Back landed on the page's first entry: put the guard's entry back and ask.
      window.history.pushState(null, "", window.location.href);
      setLeaving({ back: true });
    };
    const ask = (href: string) => setLeaving({ href });
    openGuard = ask;
    window.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPopState);
    return () => {
      if (openGuard === ask) openGuard = null;
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPopState);
    };
  }, [dirty]);

  /** Leaves without asking. The guard's own history entry is replaced, so Back from the next page skips it. */
  const go = useCallback(
    (href: string) => {
      if (armed.current) router.replace(href);
      else router.push(href);
    },
    [router],
  );

  const leave = useCallback((href: string) => (dirty ? setLeaving({ href }) : go(href)), [dirty, go]);

  const discard = () => {
    const to = leaving;
    setLeaving(null);
    if (!to) return;
    if ("href" in to) {
      go(to.href);
      return;
    }
    // Back: past the guard's entry and the page itself.
    passing.current = true;
    window.history.go(-2);
  };

  return {
    leave,
    go,
    /** The props of the page's discard `ConfirmDialog` the guard owns; the page adds its own words. */
    dialog: {
      open: leaving !== null,
      onOpenChange: (open: boolean) => {
        if (!open) setLeaving(null);
      },
      onConfirm: discard,
    },
  };
}
