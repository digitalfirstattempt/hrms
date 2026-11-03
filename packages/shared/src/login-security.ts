/** What a staff sign-in attempt came to (T-867, D-175). Prisma enum `LoginResult`. */
export const LOGIN_RESULTS = ["SUCCESS", "WRONG_PASSWORD", "OUTSIDE_SHIFT"] as const;
export type LoginResult = (typeof LOGIN_RESULTS)[number];

export const LOGIN_RESULT_LABEL: Record<LoginResult, string> = {
  SUCCESS: "Signed in",
  WRONG_PASSWORD: "Wrong password",
  OUTSIDE_SHIFT: "Outside shift",
};
