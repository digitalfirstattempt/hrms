import { randomBytes } from "node:crypto";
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

/** Signs the page in with an email and password through the API (the login form is covered in `auth.e2e-spec.ts`). */
export async function login(page: Page, person: { email: string; password: string }) {
  const response = await page.request.post(`${API_URL}/auth/login`, { data: { email: person.email, password: person.password }, headers: WRITE_HEADERS });
  expect(response.ok(), `sign-in as ${person.email}`).toBe(true);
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
