import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { keepPreviousData, useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { nextPickerPage, PICKER_PAGE_SIZE } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { CHAT_KEY } from "@/lib/chat-unread";

export type ChatMessage = components["schemas"]["ChatMessageResponse"];
export type ChatConversation = components["schemas"]["ChatConversation"];

/** How often the open Chat page re-reads the conversation list, the open conversation and the unread counts (no websockets, T-812). */
export const CHAT_POLL_MS = 5_000;

/** A page of the caller's direct conversations plus the company channel's row, polled while the page is open. */
export function useConversations(page: number) {
  return useQuery({
    queryKey: [CHAT_KEY, "conversations", page],
    queryFn: () => unwrap(api.GET("/chat/conversations", { params: { query: { page, pageSize: DEFAULT_PAGE_SIZE } } })),
    refetchInterval: CHAT_POLL_MS,
    placeholderData: keepPreviousData,
  });
}

/**
 * The newest `pages` pages of one conversation (`peerId` undefined = the company channel), merged oldest first. Page 1
 * is polled; older pages are read once, because a new message only ever moves the others down. A message that shifts
 * from page 1 onto a page already loaded appears twice, so the merge keeps each id once.
 */
export function useThread(peerId: string | undefined, pages: number) {
  const results = useQueries({
    queries: Array.from({ length: pages }, (_, index) => ({
      queryKey: [CHAT_KEY, "messages", peerId ?? "company", index + 1],
      queryFn: () => unwrap(api.GET("/chat/messages", { params: { query: { peerId, page: index + 1, pageSize: DEFAULT_PAGE_SIZE } } })),
      refetchInterval: index === 0 ? CHAT_POLL_MS : false,
      staleTime: index === 0 ? 0 : Infinity,
    })),
  });
  const seen = new Set<string>();
  const newestFirst: ChatMessage[] = [];
  for (const result of results) {
    for (const message of result.data?.items ?? []) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      newestFirst.push(message);
    }
  }
  const first = results[0];
  const last = results[results.length - 1];
  return {
    messages: newestFirst.reverse(),
    total: first?.data?.total ?? 0,
    isPending: first?.isPending ?? true,
    error: results.find((r) => r.error)?.error ?? null,
    loadingOlder: pages > 1 && last?.isPending === true,
    hasOlder: (first?.data?.total ?? 0) > pages * DEFAULT_PAGE_SIZE,
  };
}

/** One person by id (`GET /employees/:id`), to head a conversation that has no message yet. */
export function useChatPeer(id: string | undefined) {
  return useQuery({
    queryKey: [CHAT_KEY, "peer", id],
    queryFn: () => unwrap(api.GET("/employees/{id}", { params: { path: { id: id ?? "" } } })),
    enabled: id !== undefined,
  });
}

/** People matching `q` for the "New message" picker (`GET /employees?q=`, every role may read staff), a small page at a time with the next page on scroll (T-2444b). */
export function usePeople(q: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [CHAT_KEY, "people", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/employees", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useSendMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["SendChatMessageDto"]) => unwrap(api.POST("/chat/messages", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CHAT_KEY] }),
  });
}

/** Marks a conversation read up to a message; the answer replaces the cached unread counts. */
export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["MarkChatReadDto"]) => unwrap(api.POST("/chat/read", { body })),
    onSuccess: (unread) => {
      queryClient.setQueryData([CHAT_KEY, "unread"], unread);
      return queryClient.invalidateQueries({ queryKey: [CHAT_KEY, "conversations"] });
    },
  });
}

export function useArchiveMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/chat/messages/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CHAT_KEY] }),
  });
}
