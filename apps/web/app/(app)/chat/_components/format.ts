import type { ChatConversation } from "./queries";

/** The URL value of the company channel in `?with=`; a direct conversation is the other person's id. */
export const COMPANY = "company";

type Last = NonNullable<ChatConversation["lastMessage"]>;

/** The one-line preview of a conversation: "You: …" for the caller's own message, the sender's name first in the channel. */
export function previewLine(last: Last | null, meId: string, inChannel: boolean): string {
  if (!last) return "No messages yet.";
  if (last.senderId === meId) return `You: ${last.body}`;
  return inChannel ? `${last.senderName}: ${last.body}` : last.body;
}
