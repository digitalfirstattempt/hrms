import { expect, request, type Browser, type Page } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";

/** Valid, made-up identity and bank details for a staffing agency; the values pass the API's format checks. */
export const AGENCY_IDENTITY = {
  authorizedPersonName: "Deepa",
  aadhaar: "234567890123",
  pan: "ABCDE1234F",
  companyPan: "AABCD1234E",
  bankAccount: "123456789012",
  bankName: "Deepa Bank",
  ifsc: "HDFC0001234",
  accountHolderName: "Deepa Staffing",
} as const;

/**
 * Fills a vendor's identity and bank details, verifies the three steps and approves it, through the session on
 * `page` (a Manager or the Owner). Only an approved vendor may be given jobs or put candidates forward (D-295),
 * so a spec that needs a working vendor calls this after adding it.
 */
export async function approveVendor(page: Page, vendorId: string) {
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}/vendors/${vendorId}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
  };
  const identity = await page.request.patch(`${API_URL}/vendors/${vendorId}/identity`, { data: AGENCY_IDENTITY, headers: WRITE_HEADERS });
  expect(identity.ok(), `identity: ${await identity.text()}`).toBe(true);
  for (const step of ["IDENTITY", "TAX", "BANK"]) await post("/verification/steps", { step, result: "VERIFIED" });
  await post("/verification/approve", {});
}

export const VENDOR_PASSWORD = "vendor-e2e-password";

/** A vendor's portal sign-in, as staff give it from the vendor's sheet. */
export type PortalVendor = { id: string; name: string; email: string };

/** Signs a vendor in through the portal's own form, in a fresh browser context (no staff cookie). */
export async function vendorPage(browser: Browser, vendor: PortalVendor) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/vendor");
  // No vendor session yet: the portal sends the visitor to its own sign-in.
  await expect(page).toHaveURL(/\/vendor\/login$/);
  await page.getByLabel("Email").fill(vendor.email);
  await page.getByLabel("Password").fill(VENDOR_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/vendor$/);
  await expect(page.getByRole("heading", { name: `Welcome, ${vendor.name}` })).toBeVisible();
  return { context, page };
}

/**
 * Gives a vendor a portal login (through the staff session on `page`) and has the vendor accept the agreement in force
 * itself, as it does in the portal (D-1718): staff cannot accept for it, and approval waits for the acceptance (D-1710).
 * Call it before `approveVendor`.
 */
export async function giveVendorLoginAndAccept(page: Page, vendorId: string, email: string) {
  const login = await page.request.post(`${API_URL}/vendors/${vendorId}/login`, { data: { email, password: VENDOR_PASSWORD }, headers: WRITE_HEADERS });
  expect(login.ok(), `give the vendor a login: ${await login.text()}`).toBe(true);
  const vendor = await request.newContext();
  try {
    const signedIn = await vendor.post(`${API_URL}/vendor-portal/auth/login`, { data: { email, password: VENDOR_PASSWORD }, headers: WRITE_HEADERS });
    expect(signedIn.ok(), "vendor sign-in").toBe(true);
    const state = (await (await vendor.get(`${API_URL}/vendor-portal/agreement`)).json()) as { currentVersion: number };
    const accepted = await vendor.post(`${API_URL}/vendor-portal/agreement`, { data: { version: state.currentVersion }, headers: WRITE_HEADERS });
    expect(accepted.ok(), `accept the agreement: ${await accepted.text()}`).toBe(true);
  } finally {
    await vendor.dispose();
  }
}
