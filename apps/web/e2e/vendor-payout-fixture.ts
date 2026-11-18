import { randomUUID } from "node:crypto";
import { expect, request, type Page } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { ownerSession, createApprovedRequirement } from "./requirements-fixture";
import { approveVendor, giveVendorLoginAndAccept, VENDOR_PASSWORD } from "./vendor-fixture";

/** First Attempt's own statutory values, fake and the same every run (as in `invoices.e2e-spec.ts`), so specs running in parallel never change what another reads. */
const COMPANY = {
  gstin: "27AAPFU0939F1ZV",
  state: "Maharashtra",
  legalName: "Deepa Staffing Private Limited",
  address: "12 Test Road, Pune, Maharashtra 411001",
  bankHolder: "Deepa Staffing Private Limited",
  bankName: "Test Bank",
  bankBranch: "Pune Main",
  bankAccountNumber: "000123456789",
  bankIfsc: "TEST0000001",
  sacCode: "998512",
};
/** The client's GSTIN: state code 27 like ours, so the tax splits into CGST + SGST. */
const CLIENT_GSTIN = "27BBBBB1111B1Z5";
const PDF = Buffer.from("%PDF-1.7\nDeepa resume\n%%EOF\n");

/** What the vendor is paid: a flat ₹50,000 due on the joining day, with a 30 day replacement period. */
export const PAYOUT_FLAT_PAISE = 5_000_000;
export const REPLACEMENT_DAYS = 30;
/**
 * The candidate joined this many days ago, so the replacement period is over: only then may the Owner approve and pay the
 * payout (the claw-back is taken from money that was paid). A dropout inside the period is recorded afterwards, for the
 * day `LEFT_ON_DAY_6`: day 6 of 30, a pro rata liability of 24/30 of ₹50,000 = ₹40,000.
 */
export const JOINED_DAYS_AGO = 40;
export const LEFT_AFTER_DAYS = 6;
export const LIABILITY_PAISE = 4_000_000;

/** Today in India as `YYYY-MM-DD` (the API's business day; `en-CA` formats a date that way). */
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
export function daysAgo(days: number) {
  const date = new Date(`${today()}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

export type VendorPayoutFixture = { payoutId: string; code: number; vendorId: string; vendorName: string; candidateName: string };

/**
 * A vendor payout, made through the API as the app would: a Manager's client and approved job, an approved vendor with a
 * flat payout and a replacement period, a candidate the vendor sent through its portal, selected, joined `JOINED_DAYS_AGO`
 * days ago and moved to Joined (that raises the payout, D-100). `page` is signed in as the Manager who owns it all. With
 * `paid` the client's invoice is raised and paid, then the Owner approves the payout and pays it in full (a claw-back
 * can only be recovered from money that was paid, D-352).
 */
export async function createVendorPayout(page: Page, options: { paid: boolean }): Promise<VendorPayoutFixture> {
  const tag = randomUUID().slice(0, 8);
  const send = async (method: "post" | "get" | "put", path: string, data?: object) => {
    const response =
      method === "get" ? await page.request.get(`${API_URL}${path}`) : await page.request[method](`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as Record<string, unknown> & { id: string };
  };
  const me = await send("get", "/auth/me");
  const client = await send("post", "/clients", {
    name: `Deepa Textiles ${tag}`,
    managerId: me.id,
    gstin: CLIENT_GSTIN,
    address: "7 Client Lane, Pune, Maharashtra 411002",
    feePaise: 3_600_000,
    billingDays: 0,
    feeModel: "PER_JOINING",
  });
  // A client is billed only once its onboarding is approved (D-223); the Manager who runs it approves it.
  await send("post", `/clients/${client.id}/approval`, { decision: "APPROVED" });
  const requirement = await createApprovedRequirement(page, { clientId: client.id, title: `Telecaller ${tag}`, openings: 1 });

  const vendorName = `Deepa Staffing Payout ${tag}`;
  const vendor = await send("post", "/vendors", {
    name: vendorName,
    city: "Pune",
    contactName: "Deepa",
    contactPhone: `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`,
    payoutKind: "FLAT",
    payoutFlatPaise: PAYOUT_FLAT_PAISE,
    payoutDays: 0,
    replacementDays: REPLACEMENT_DAYS,
  });
  const email = `deepa.payout.${tag}@agency.test`;
  // Approval waits for the vendor's own acceptance of the agreement in force (D-1710, D-1718).
  await giveVendorLoginAndAccept(page, vendor.id, email);
  await approveVendor(page, vendor.id);
  await send("post", `/vendors/${vendor.id}/requirements`, { requirementId: requirement.id });

  // The vendor puts a candidate forward through its portal, as its own session.
  const portal = await request.newContext();
  const candidateName = `Deepa Candidate ${tag}`;
  const login = await portal.post(`${API_URL}/vendor-portal/auth/login`, { data: { email, password: VENDOR_PASSWORD }, headers: WRITE_HEADERS });
  expect(login.ok(), "vendor sign-in").toBe(true);
  const portalSend = async (method: "post" | "put", path: string, options: { data?: object; multipart?: { file: { name: string; mimeType: string; buffer: Buffer } } }) => {
    const response = await portal[method](`${API_URL}${path}`, { ...options, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const candidate = await portalSend("post", "/vendor-portal/submissions", {
    data: {
      name: candidateName,
      phone: `8${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`,
      currentLocation: "Pune",
      experienceMonths: 24,
      currentCtcPaise: 24_000_000,
      expectedCtcPaise: 30_000_000,
      noticePeriodDays: 30,
      consent: true,
    },
  });
  await portalSend("put", `/vendor-portal/submissions/${candidate.id}/resume`, { multipart: { file: { name: "deepa-cv.pdf", mimeType: "application/pdf", buffer: PDF } } });
  await portalSend("post", `/vendor-portal/submissions/${candidate.id}/submit`, { data: { requirementId: requirement.id } });
  await portal.dispose();

  // Staff select the candidate, record the joining and move them to Joined: the payout is raised.
  const submissions = (await send("get", `/submissions?candidateId=${candidate.id}`)) as unknown as { items: { id: string }[] };
  const submission = submissions.items[0];
  expect(submission, "the vendor's submission is in the pipeline").toBeDefined();
  await send("post", `/submissions/${submission!.id}/move`, { stage: "SELECTED" });
  const joining = await send("post", "/joinings", { submissionId: submission!.id, joiningDate: daysAgo(JOINED_DAYS_AGO) });
  await send("post", `/submissions/${submission!.id}/move`, { stage: "JOINED" });
  const payouts = (await send("get", `/vendor-payouts?vendorId=${vendor.id}`)) as unknown as { items: { id: string; code: number }[] };
  expect(payouts.items, "one payout was raised").toHaveLength(1);
  const payout = payouts.items[0]!;

  if (options.paid) {
    // The Owner bills the client, records the client's payment, approves the payout and pays the vendor in full.
    const owner = await ownerSession();
    const ownerSend = async (method: "post" | "put", path: string, data: object) => {
      const response = await owner[method](`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
      expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
      return (await response.json()) as { id: string; totalPaise: number };
    };
    await ownerSend("put", "/company-settings", COMPANY);
    const invoice = await ownerSend("post", "/invoices", { clientId: client.id, joiningIds: [joining.id] });
    await ownerSend("post", "/payments", { invoiceId: invoice.id, amountPaise: invoice.totalPaise, receivedOn: today(), method: "BANK_TRANSFER", reference: `UTR${tag}` });
    await ownerSend("post", `/vendor-payouts/${payout.id}/approve`, {});
    await ownerSend("post", `/vendor-payouts/${payout.id}/pay`, { paidOn: today(), method: "BANK_TRANSFER", reference: `PAY${tag}` });
  }
  return { payoutId: payout.id, code: payout.code, vendorId: vendor.id, vendorName, candidateName };
}
