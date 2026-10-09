/**
 * How many answers a poll on an announcement offers (T-413, D-026). The API validates it; the post
 * form uses it to start with the minimum and stop adding at the maximum.
 */
export const MIN_POLL_OPTIONS = 2;
export const MAX_POLL_OPTIONS = 10;
