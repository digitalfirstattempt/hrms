import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type AssistantMessage = components["schemas"]["AssistantMessageDto"];
export type AssistantReply = components["schemas"]["AssistantReplyResponse"];

/** Whether the server has an AI key (`GET /assistant/status`). Without one the page says it is not set up. */
export function useAssistantStatus() {
  return useQuery({
    queryKey: ["ai", "status"],
    queryFn: () => unwrap(api.GET("/assistant/status")),
  });
}

/** Asks the assistant (`POST /assistant/ask`). The server keeps nothing: the conversation goes up with every question. */
export function useAskAssistant() {
  return useMutation({
    mutationFn: (messages: AssistantMessage[]) => unwrap(api.POST("/assistant/ask", { body: { messages } })),
  });
}
