import { expect, request, type APIRequestContext, type Page } from "@playwright/test";
import { API_URL, seedOwner, WRITE_HEADERS } from "./env";

let owner: Promise<APIRequestContext> | undefined;

/** An API session of the seeded Owner, signed in once per worker. */
export function ownerSession(): Promise<APIRequestContext> {
  owner ??= (async () => {
    const context = await request.newContext();
    const response = await context.post(`${API_URL}/auth/login`, { data: seedOwner(), headers: WRITE_HEADERS });
    expect(response.ok(), "sign-in as the Owner").toBe(true);
    return context;
  })();
  return owner;
}

/**
 * Has the Owner approve a new client (D-2171: a client starts pending and On hold, and takes no requirement until
 * approved). A client already approved is left as it is.
 */
export async function approveClient(clientId: string) {
  const owner = await ownerSession();
  const read = await owner.get(`${API_URL}/clients/${clientId}`);
  expect(read.ok(), `/clients/${clientId}: ${await read.text()}`).toBe(true);
  if (((await read.json()) as { approvalStatus: string }).approvalStatus === "APPROVED") return;
  const approved = await owner.post(`${API_URL}/clients/${clientId}/approval`, { data: { decision: "APPROVED" }, headers: WRITE_HEADERS });
  expect(approved.ok(), `approve client: ${await approved.text()}`).toBe(true);
}

/**
 * Approves the client (`approveClient`), then adds a requirement through `page`'s session, submits it for approval and has the Owner approve it (D-234, D-235:
 * the person who submitted it cannot approve it unless they are the Owner). A new requirement cannot take a
 * submission or be published to vendors until then, so every spec that needs a working job creates it here.
 */
export async function createApprovedRequirement(page: Page, data: { clientId: string } & Record<string, unknown>) {
  await approveClient(data.clientId);
  const created = await page.request.post(`${API_URL}/requirements`, { data, headers: WRITE_HEADERS });
  expect(created.ok(), `/requirements: ${await created.text()}`).toBe(true);
  const requirement = (await created.json()) as { id: string };
  const submitted = await page.request.post(`${API_URL}/requirements/${requirement.id}/submit-for-approval`, { headers: WRITE_HEADERS });
  expect(submitted.ok(), `submit for approval: ${await submitted.text()}`).toBe(true);
  const approved = await (await ownerSession()).post(`${API_URL}/requirements/${requirement.id}/approve`, { headers: WRITE_HEADERS });
  expect(approved.ok(), `approve: ${await approved.text()}`).toBe(true);
  return requirement;
}
