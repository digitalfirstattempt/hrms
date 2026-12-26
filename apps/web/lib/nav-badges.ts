import { useQuery } from "@tanstack/react-query";
import { APPLICATION_CALL_STATUS_NONE, type NavItem } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { useChatUnread } from "@/lib/chat-unread";

/** The sidebar entries that carry a count (PT-1, T-2393). */
export const CHAT_SLUG = "chat";
export const APPLICATIONS_SLUG = "candidates/applications";
export const PARTNER_APPLICATIONS_SLUG = "candidates/partner-applications";

/** How often the inbox counts re-check while the tab is visible. A write in the module refreshes them at once. */
const INBOX_POLL_MS = 60_000;

/** The count for each sidebar entry that has one, by slug. Zero and unknown counts are left out. */
export type NavBadges = Record<string, number>;

/** What a badge says to a screen reader, by slug. */
export function badgeLabel(slug: string, count: number): string {
  if (slug === CHAT_SLUG) return `${count} unread chat messages`;
  if (slug === APPLICATIONS_SLUG) return `${count} applications waiting`;
  if (slug === PARTNER_APPLICATIONS_SLUG) return `${count} partner applications not called yet`;
  return `${count} waiting`;
}

/** The count as the badge prints it: "99+" above 99. */
export function badgeText(count: number): string {
  return count > 99 ? "99+" : String(count);
}

/**
 * The sum of the badges of these entries and their children: what a closed section shows on its label (R-11). A slug
 * counts once, though a module's first child repeats it.
 */
export function badgeTotal(items: NavItem[], badges: NavBadges): number {
  const slugs = new Set(items.flatMap((item) => [item.slug, ...(item.children ?? []).map((c) => c.slug)]));
  return [...slugs].reduce((sum, slug) => sum + (badges[slug] ?? 0), 0);
}

/** The badges as a map, leaving out a count that is zero, missing or not a whole positive number. */
export function toNavBadges(counts: Record<string, number | undefined>): NavBadges {
  return Object.fromEntries(Object.entries(counts).filter((entry): entry is [string, number] => Number.isInteger(entry[1]) && (entry[1] ?? 0) > 0));
}

/**
 * The sidebar counts (T-812, T-2393): unread chat messages, applications nobody has opened yet
 * (`GET /job-applications?unviewed=true`) and partner applications nobody has called yet
 * (`GET /submissions?origin=VENDOR&callStatus=none`, T-2530, D-22523: the "Not called yet" filter of that page, so the
 * two numbers are one; Joined and Dropped rows are left out by the API), plus the same filter of its "No job yet" view
 * (`GET /partner-candidates?callStatus=none`, T-2543). Each reads only the `total` of a one-row page, in the caller's
 * scope, and only when the person's nav holds the entry. The keys start with the module's key, so a write there
 * refreshes the count.
 */
export function useNavBadges(items: NavItem[]): NavBadges {
  const slugs = new Set(items.flatMap((item) => [item.slug, ...(item.children ?? []).map((c) => c.slug)]));
  const chat = useChatUnread();
  const applications = useQuery({
    queryKey: ["job-applications", "nav-badge"],
    queryFn: () => unwrap(api.GET("/job-applications", { params: { query: { unviewed: true, pageSize: 1 } } })),
    enabled: slugs.has(APPLICATIONS_SLUG),
    refetchInterval: INBOX_POLL_MS,
  });
  const partner = useQuery({
    queryKey: ["candidates", "partner-applications", "nav-badge"],
    queryFn: () => unwrap(api.GET("/submissions", { params: { query: { origin: "VENDOR", callStatus: APPLICATION_CALL_STATUS_NONE, pageSize: 1 } } })),
    enabled: slugs.has(PARTNER_APPLICATIONS_SLUG),
    refetchInterval: INBOX_POLL_MS,
  });
  const noJob = useQuery({
    queryKey: ["candidates", "partner-applications", "no-job", "nav-badge"],
    queryFn: () => unwrap(api.GET("/partner-candidates", { params: { query: { callStatus: APPLICATION_CALL_STATUS_NONE, pageSize: 1 } } })),
    enabled: slugs.has(PARTNER_APPLICATIONS_SLUG),
    refetchInterval: INBOX_POLL_MS,
  });
  return toNavBadges({
    [CHAT_SLUG]: slugs.has(CHAT_SLUG) ? chat.data?.total : undefined,
    [APPLICATIONS_SLUG]: applications.data?.total,
    [PARTNER_APPLICATIONS_SLUG]: (partner.data?.total ?? 0) + (noJob.data?.total ?? 0),
  });
}
