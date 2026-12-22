import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { SUGGESTIONS_KEY } from "@/lib/query-keys";

export type Suggestions = components["schemas"]["SuggestionsResponse"];
export type TeamReport = components["schemas"]["TeamReportResponse"];
export type TeamReportBody = components["schemas"]["TeamReportDto"];

/**
 * Whether the server has an AI key (`GET /assistant/status`, T-603). Read by the AI assistant page, the dashboard's "Focus today" card
 * and the Reports "Team report" dialog (T-810), so it lives here and not in one module's `_components`. Without a key each says it is not set up.
 */
export function useAssistantStatus() {
  return useQuery({
    queryKey: ["ai", "status"],
    queryFn: () => unwrap(api.GET("/assistant/status")),
  });
}

/**
 * Today's "what to focus on" items (`GET /assistant/suggestions`, T-810). The API writes them once a day and keeps them, so a repeat is
 * free; a failure is not kept, so nothing here retries on its own (each try may call the AI service) and a focus change does not refetch.
 * With AI off for the agency the API answers from fixed rules (`source: "RULES"`, T-1910), so it always has an answer.
 */
export function useSuggestions() {
  return useQuery({
    queryKey: SUGGESTIONS_KEY,
    queryFn: () => unwrap(api.GET("/assistant/suggestions")),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 30 * 60_000,
  });
}

/** Writes a team report (`POST /assistant/team-report`, T-810). Nothing is saved: the text only shows in the dialog. */
export function useTeamReport() {
  return useMutation({
    mutationFn: (body: TeamReportBody) => unwrap(api.POST("/assistant/team-report", { body })),
  });
}
