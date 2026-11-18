import { randomBytes } from "node:crypto";
import type { Role } from "@fa/shared";
import { expect, type APIRequestContext, type APIResponse, type Page, test } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";

export type TestUser = { name: string; email: string; password: string };

/**
 * The test user for a role, made by `global-setup.ts` for this run: the set of the worker running the test (T-2134),
 * so two tests at once never share a Manager, TL, Recruiter or Accounts person. The Owner is the same everywhere.
 */
export function userFor(role: Role): TestUser {
  const sets = JSON.parse(process.env.E2E_USERS ?? "[]") as Partial<Record<Role, TestUser>>[];
  const user = sets[test.info().parallelIndex]?.[role];
  if (!user) throw new Error(`No ${role} test user. Run the suite with playwright.config.ts (it runs global-setup.ts).`);
  return user;
}

/**
 * Signs the page's browser context in through the API, skipping the login form (covered in `auth.e2e-spec.ts`).
 * The API sets the httpOnly session cookie on its host, which the context then sends to it.
 */
export async function signInAs(page: Page, role: Role) {
  const response = await postLogin(page.request, "/auth/login", userFor(role));
  expect(response.ok(), `sign-in as ${role}`).toBe(true);
}

/** Signs the page in with an email and password through the API (the login form is covered in `auth.e2e-spec.ts`). */
export async function login(page: Page, person: { email: string; password: string }) {
  const response = await postLogin(page.request, "/auth/login", person);
  expect(response.ok(), `sign-in as ${person.email}`).toBe(true);
}

/**
 * A staff (`/auth/login`) or vendor (`/vendor-portal/auth/login`) sign-in that waits out a 429 (T-2134). The API counts
 * sign-ins still being checked against the per-IP limit (T-709), and every worker signs in from one address, so a burst
 * of right passwords can be told to wait a second; the 429 carries `Retry-After`, which a real client also honours.
 */
export async function postLogin(
  context: APIRequestContext,
  path: "/auth/login" | "/vendor-portal/auth/login",
  person: { email: string; password: string },
): Promise<APIResponse> {
  for (let attempt = 1; ; attempt++) {
    const response = await context.post(`${API_URL}${path}`, { data: { email: person.email, password: person.password }, headers: WRITE_HEADERS });
    if (response.status() !== 429 || attempt === 10) return response;
    const seconds = Math.min(Math.max(Number(response.headers()["retry-after"] ?? "1") || 1, 1), 5);
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  }
}

/**
 * Adds a Deepa of a role (reporting to the Owner) through the Owner's session on `page`, then signs `page` in as them.
 * For a spec that changes what is personal to the person (their password, bell choices, daily counts): the shared
 * per-role users other specs use stay untouched. Pick a role that may report to the Owner (the Manager).
 */
export async function signInAsNewPerson(page: Page, role: Role) {
  await signInAs(page, "BOSS");
  const owner = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const runId = Date.now().toString(36) + randomBytes(2).toString("hex");
  const person = { name: `Deepa Own ${runId}`, email: `deepa.own.${runId}@firstattempt.test`, password: randomBytes(12).toString("base64url") };
  const created = await page.request.post(`${API_URL}/employees`, {
    data: { ...person, role, reportsToId: owner.id, employeeType: "FULL_TIME", paymentFrequency: "MONTHLY" },
    headers: WRITE_HEADERS,
  });
  expect(created.ok(), "add the person").toBe(true);
  await login(page, person);
  return person;
}
