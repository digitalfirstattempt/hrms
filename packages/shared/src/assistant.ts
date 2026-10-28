import { SCHEDULING_ROLES, type Role } from "./roles.js";

/**
 * AI assistant (T-603, D-094): questions over the caller's own data and candidate matching. The API runs every
 * lookup with the caller's data scope; the web app only shows what it returns.
 */

/** Who opens the assistant: Owner, Manager and TL (the `ai` NavItem). */
export const ASSISTANT_ROLES = SCHEDULING_ROLES;

export function canUseAssistant(role: Role): boolean {
  return ASSISTANT_ROLES.some((r) => r === role);
}

/** Longest question, and longest earlier message sent back with it, in characters. */
export const MAX_ASSISTANT_MESSAGE = 500;

/** Most messages (questions and answers together) one request carries. */
export const MAX_ASSISTANT_MESSAGES = 10;
