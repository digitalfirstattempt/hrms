import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

/** First segment of every chat query key, so a chat write refreshes the badge (T-812, D-150). */
export const CHAT_KEY = "chat";

/** How often the Chat nav badge re-checks while the tab is visible. The Chat page itself polls faster. */
const BADGE_POLL_MS = 15_000;

/** Unread chat messages (`GET /chat/unread`), polled while the tab is visible. The Chat page passes its own, shorter interval. */
export function useChatUnread(pollMs: number = BADGE_POLL_MS) {
  return useQuery({
    queryKey: [CHAT_KEY, "unread"],
    queryFn: () => unwrap(api.GET("/chat/unread")),
    refetchInterval: pollMs,
  });
}
