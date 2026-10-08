import type { Role } from "@fa/shared";

/**
 * Temporary role preview until real auth (TODO.md T-104/T-105).
 * The role lives in a cookie so server components can read it. It only changes what the UI shows;
 * it is NOT an access control — the API must enforce roles (T-103).
 */
export const PREVIEW_ROLE_COOKIE = "fa_preview_role";
export const DEFAULT_PREVIEW_ROLE: Role = "MANAGER";
