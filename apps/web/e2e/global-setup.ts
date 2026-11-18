import { randomBytes } from "node:crypto";
import { REPORTS_TO, ROLE_LABEL, ROLES, type Role } from "@fa/shared";
import { type FullConfig, request } from "@playwright/test";
import { API_URL, WRITE_HEADERS, seedOwner } from "./env";
import { assertLoopbackApi } from "./guard";
import type { TestUser } from "./users";

/**
 * Signs in as the seeded Owner and adds one person per other role through `POST /employees`, each
 * reporting along `REPORTS_TO` (Manager → Owner, TL → Manager, …). Emails carry a run id, so runs never
 * collide; the password is random per run and only kept in memory (`E2E_USERS`, read by `users.ts`).
 *
 * One such set per parallel worker (T-2134): what is personal to a person (the day's attendance and its automatic
 * break, the bell, sessions) then never races between two tests running at once. The Owner is the one seeded person,
 * shared by every worker.
 */
export default async function globalSetup(config: FullConfig) {
  assertLoopbackApi(API_URL, process.env);
  const owner = seedOwner();
  const api = await request.newContext({ extraHTTPHeaders: WRITE_HEADERS });
  try {
    const login = await api.post(`${API_URL}/auth/login`, { data: owner });
    if (!login.ok()) {
      throw new Error(`Owner sign-in failed (${login.status()}) at ${API_URL}. Is the API up and the database seeded (pnpm db:seed)?`);
    }
    const ownerUser = (await login.json()) as { id: string; name: string };

    const runId = Date.now().toString(36);
    const password = randomBytes(12).toString("base64url");
    const sets: Partial<Record<Role, TestUser>>[] = [];
    for (let worker = 0; worker < Math.max(1, config.workers); worker++) {
      const users: Partial<Record<Role, TestUser>> = { BOSS: { ...owner, name: ownerUser.name } };
      const ids: Partial<Record<Role, string>> = { BOSS: ownerUser.id };
      // ROLES is ordered top-down except Accounts, which reports to a Manager, so this order always has the boss first.
      for (const role of ROLES.filter((r) => r !== "BOSS")) {
        const boss = REPORTS_TO[role];
        const email = `deepa.${role.toLowerCase()}.${runId}.w${worker}@firstattempt.test`;
        const user = { name: `Deepa (${ROLE_LABEL[role]})`, email, password };
        const created = await api.post(`${API_URL}/employees`, {
          data: { ...user, role, reportsToId: boss ? ids[boss] : null, employeeType: "FULL_TIME", paymentFrequency: "MONTHLY" },
        });
        if (!created.ok()) throw new Error(`Could not add the ${role} test user (${created.status()}): ${await created.text()}`);
        ids[role] = ((await created.json()) as { id: string }).id;
        users[role] = user;
      }
      sets.push(users);
    }
    // Copied into every worker's environment by Playwright; `users.ts` picks the set of the test's worker.
    process.env.E2E_USERS = JSON.stringify(sets);
  } finally {
    await api.dispose();
  }
}
