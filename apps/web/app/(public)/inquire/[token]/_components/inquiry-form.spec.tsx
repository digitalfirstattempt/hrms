// @vitest-environment jsdom
import { EMAIL_MESSAGE, PHONE_MESSAGE } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InquiryForm, InquiryPage } from "./inquiry-form";

const mocks = vi.hoisted(() => ({ bodies: [] as Record<string, unknown>[] }));
vi.mock("./queries", () => ({
  usePublicInquiryForm: () => ({ isPending: false, error: null, data: { agencyName: "Deepa Staffing", formStamp: "stamp" } }),
  useSendInquiry: () => ({
    mutate: (body: Record<string, unknown>, options: { onSuccess: () => void }) => {
      mocks.bodies.push(body);
      options.onSuccess();
    },
    error: null,
    isPending: false,
  }),
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.bodies = [];
});
afterEach(cleanup);

async function send(email: string, phone: string) {
  const user = userEvent.setup();
  render(<InquiryForm token="t" />);
  await user.type(screen.getByLabelText(/Your name/), "Deepa");
  if (email) await user.type(screen.getByLabelText(/^Email/), email);
  if (phone) await user.type(screen.getByLabelText(/Mobile number/), phone);
  await user.type(screen.getByLabelText(/What do you need/), "Five people");
  await user.click(screen.getByRole("button", { name: "Send inquiry" }));
}

describe("InquiryForm email and phone (T-2441a)", () => {
  it("shows the shared sentences by the fields and sends nothing", async () => {
    await send("deepa@example", "98765");
    expect(screen.getByText(EMAIL_MESSAGE)).toBeTruthy();
    expect(screen.getByText(PHONE_MESSAGE)).toBeTruthy();
    expect(screen.getByLabelText(/Mobile number/).getAttribute("aria-invalid")).toBe("true");
    expect(mocks.bodies).toEqual([]);
  });

  it("sends a valid email and mobile", async () => {
    await send("deepa@example.test", "+91 98765 43210");
    expect(mocks.bodies).toEqual([
      { name: "Deepa", company: null, email: "deepa@example.test", phone: "+91 98765 43210", message: "Five people", formStamp: "stamp", website: undefined },
    ]);
    expect(screen.getByText(/Inquiry sent/)).toBeTruthy();
  });

  it("leaves empty email and phone to the API's either-one rule", async () => {
    await send("", "");
    expect(mocks.bodies[0]).toMatchObject({ email: null, phone: null });
  });
});

it("puts the agency of the link on the page, not a fixed name (T-2508)", () => {
  render(<InquiryPage token="t" />);
  expect(screen.getByText(/^Deepa Staffing · /)).toBeTruthy();
  expect(document.body.textContent).not.toContain("First Attempt");
});
