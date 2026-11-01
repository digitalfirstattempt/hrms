import { isOwner, type Role } from "./roles.js";

/** Longest chat message, in characters (T-812, D-TBD). The API refuses more; the box counts down to it. */
export const CHAT_MESSAGE_MAX = 2000;

/** Who may archive a company channel message (T-812, D-TBD): the Owner, any one. Nobody archives a direct message. */
export function canArchiveChatMessage(role: Role): boolean {
  return isOwner(role);
}
