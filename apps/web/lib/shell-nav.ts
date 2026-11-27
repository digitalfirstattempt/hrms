"use client";

import { createContext, useContext } from "react";
import type { NavItem } from "@fa/shared";

/**
 * The staff shell's nav entries as the signed-in person sees them (role, permissions, settings), set by `AppShell`
 * (T-2393). Null outside the staff shell (vendor portal, public pages, tests).
 */
export const ShellNavContext = createContext<NavItem[] | null>(null);

/** The shell's entries, or null outside the staff shell. Read it to draw something from the nav inside a page. */
export function useShellNavItems(): NavItem[] | null {
  return useContext(ShellNavContext);
}
