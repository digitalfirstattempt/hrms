// @vitest-environment jsdom
import { EMAIL_MESSAGE, GSTIN_CHECKSUM_MESSAGE, GSTIN_STATE_MESSAGE, PHONE_MESSAGE } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { OnboardingIntake, OnboardingPage } from "./onboarding-intake";

const mocks = vi.hoisted(() => ({ bodies: [] as Record<string, unknown>[] }));
vi.mock("./queries", () => ({
  useOnboardingLink: () => ({ isPending: false, error: null, data: { agencyName: "Deepa Staffing", companyHint: null, submitted: false, documentCount: 0 } }),
  useSubmitOnboarding: () => ({
    mutate: (body: Record<string, unknown>, options: { onSuccess: (r: { reference: string }) => void }) => {
      mocks.bodies.push(body);
      options.onSuccess({ reference: "ONB-0001" });
    },
    error: null,
    isPending: false,
  }),
  useUploadOnboardingDocument: () => ({ mutate: vi.fn(), error: null, isPending: false }),
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.bodies = [];
});
afterEach(cleanup);

type Typed = { gstin?: string; phone?: string; email?: string; second?: { phone?: string; email?: string } };

async function send({ gstin, phone, email, second }: Typed) {
  const user = userEvent.setup();
  render(<OnboardingIntake token="t" />);
  await user.type(screen.getByLabelText(/Company name/), "Deepa Textiles");
  if (gstin) await user.type(screen.getByLabelText(/GSTIN/), gstin);
  const names = () => screen.getAllByLabelText(/^Name/);
  await user.type(names()[0], "Deepa");
  if (phone) await user.type(screen.getAllByLabelText(/^Phone/)[0], phone);
  if (email) await user.type(screen.getAllByLabelText(/^Email/)[0], email);
  if (second) {
    await user.click(screen.getByRole("button", { name: /Add another contact/ }));
    await user.type(names()[1], "Deepa K");
    if (second.phone) await user.type(screen.getAllByLabelText(/^Phone/)[1], second.phone);
    if (second.email) await user.type(screen.getAllByLabelText(/^Email/)[1], second.email);
  }
  await user.click(screen.getByRole("button", { name: "Send details" }));
}

describe("OnboardingIntake GSTIN and contact checks (T-2441a)", () => {
  it("shows the GSTIN check-character sentence and sends nothing", async () => {
    await send({ gstin: "27AAPFU0939F1ZW" });
    expect(screen.getByText(GSTIN_CHECKSUM_MESSAGE)).toBeTruthy();
    expect(screen.getByLabelText(/GSTIN/).getAttribute("aria-invalid")).toBe("true");
    expect(mocks.bodies).toEqual([]);
  });

  it("names a bad state code", async () => {
    await send({ gstin: "00AAPFU0939F1ZV" });
    expect(screen.getByText(GSTIN_STATE_MESSAGE)).toBeTruthy();
    expect(mocks.bodies).toEqual([]);
  });

  it("shows the phone and email sentences by the contact they belong to", async () => {
    await send({ phone: "9876543210", second: { phone: "022 2345 6789", email: "deepa@example" } });
    expect(screen.getByText(PHONE_MESSAGE)).toBeTruthy();
    expect(screen.getByText(EMAIL_MESSAGE)).toBeTruthy();
    expect(screen.getAllByLabelText(/^Phone/)[0].getAttribute("aria-invalid")).toBeNull();
    expect(screen.getAllByLabelText(/^Phone/)[1].getAttribute("aria-invalid")).toBe("true");
    expect(mocks.bodies).toEqual([]);
  });

  it("sends a lower-case GSTIN upper-cased with valid contacts", async () => {
    await send({ gstin: "27aapfu0939f1zv", phone: "+91 98765 43210", email: "deepa@example.test" });
    expect(mocks.bodies).toHaveLength(1);
    expect(mocks.bodies[0]).toMatchObject({
      companyName: "Deepa Textiles",
      gstin: "27AAPFU0939F1ZV",
      contacts: [{ name: "Deepa", designation: null, email: "deepa@example.test", phone: "+91 98765 43210" }],
    });
  });

  it("sends empty GSTIN, phone and email as null", async () => {
    await send({});
    expect(mocks.bodies[0]).toMatchObject({ gstin: null, contacts: [{ name: "Deepa", email: null, phone: null }] });
  });
});

it("puts the agency of the link on the page, not a fixed name (T-2508)", () => {
  render(<OnboardingPage token="t" />);
  expect(screen.getByText(/^Deepa Staffing · /)).toBeTruthy();
  expect(document.body.textContent).not.toContain("First Attempt");
});
