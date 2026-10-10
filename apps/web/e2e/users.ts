import type { Role } from "@fa/shared";
import { expect, type Page } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";

export type TestUser = { name: string; email: string; password: string };

/** The test user for a role, made by `global-setup.ts` for this run. */
export function userFor(role: Role): TestUser {
  const users = JSON.parse(process.env.E2E_USERS ?? "{}") as Partial<Record<Role, TestUser>>;
  const user = users[role];
  if (!user) throw new Error(`No ${role} test user. Run the suite with playwright.config.ts (it runs global-setup.ts).`);
  return user;
}

/**
 * Signs the page's browser context in through the API, skipping the login form (covered in `auth.e2e-spec.ts`).
 * The API sets the httpOnly session cookie on its host, which the context then sends to it.
 */
export async function signInAs(page: Page, role: Role) {
  const { email, password } = userFor(role);
  const response = await page.request.post(`${API_URL}/auth/login`, { data: { email, password }, headers: WRITE_HEADERS });
  expect(response.ok(), `sign-in as ${role}`).toBe(true);
}
