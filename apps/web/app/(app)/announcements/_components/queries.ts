import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type Announcement = components["schemas"]["AnnouncementResponse"];
export type AnnouncementListParams = NonNullable<operations["AnnouncementsController_list"]["parameters"]["query"]>;

const ANNOUNCEMENTS = "announcements";

/** One page of the announcements meant for the caller (`GET /announcements`), newest first. */
export function useAnnouncements(params: AnnouncementListParams) {
  return useQuery({
    queryKey: [ANNOUNCEMENTS, "list", params],
    queryFn: () => unwrap(api.GET("/announcements", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export function usePostAnnouncement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["CreateAnnouncementDto"]) => unwrap(api.POST("/announcements", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [ANNOUNCEMENTS] }),
  });
}

/** Votes in an announcement's poll (`POST /announcements/{id}/vote`). Votes are final; a second one is a 409. */
export function useVoteAnnouncement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, optionId }: { id: string; optionId: string }) =>
      unwrap(api.POST("/announcements/{id}/vote", { params: { path: { id } }, body: { optionId } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [ANNOUNCEMENTS] }),
  });
}

export function useArchiveAnnouncement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/announcements/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [ANNOUNCEMENTS] }),
  });
}
