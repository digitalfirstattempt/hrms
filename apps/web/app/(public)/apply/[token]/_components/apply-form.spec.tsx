// @vitest-environment jsdom
import { EMAIL_MESSAGE, PHONE_MESSAGE } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ApplyForm, ApplyPage } from "./apply-form";

const mocks = vi.hoisted(() => ({ bodies: [] as Record<string, unknown>[], customFields: [] as unknown[] }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("./queries", () => ({
  usePublicJob: () => ({
    isPending: false,
    error: null,
    data: { agencyName: "Deepa Staffing",
      title: "Field sales",
      clientName: null,
      location: null,
      experienceMinYears: null,
      experienceMaxYears: null,
      salaryMinPaise: null,
      salaryMaxPaise: null,
      qualification: null,
      industry: null,
      description: null,
      customFields: mocks.customFields,
    },
  }),
  useApply: () => ({
    mutate: (body: Record<string, unknown>, options: { onSuccess: (r: unknown) => void }) => {
      mocks.bodies.push(body);
      options.onSuccess({ reference: "APP-0001", resumeKept: true });
    },
    error: null,
    isPending: false,
  }),
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.bodies = [];
  mocks.customFields = [];
});
afterEach(cleanup);

async function apply(phone: string, email: string) {
  const user = userEvent.setup();
  render(<ApplyForm token="t" />);
  await user.type(screen.getByLabelText(/Your name/), "Deepa");
  await user.type(screen.getByLabelText(/Mobile number/), phone);
  if (email) await user.type(screen.getByLabelText(/^Email/), email);
  await user.click(screen.getByRole("button", { name: "Send application" }));
}

describe("ApplyForm phone and email (T-2441a)", () => {
  it("shows the shared sentences by the fields and sends nothing", async () => {
    await apply("5876543210", "deepa@example");
    expect(screen.getByText(PHONE_MESSAGE)).toBeTruthy();
    expect(screen.getByText(EMAIL_MESSAGE)).toBeTruthy();
    expect(screen.getByLabelText(/^Email/).getAttribute("aria-invalid")).toBe("true");
    expect(mocks.bodies).toEqual([]);
  });

  it("sends a valid mobile with no email", async () => {
    await apply("098765 43210", "");
    expect(mocks.bodies).toHaveLength(1);
    expect(mocks.bodies[0]).toMatchObject({ name: "Deepa", phone: "098765 43210", email: null });
    expect(screen.getByText(/Application sent/)).toBeTruthy();
  });
});

describe("ApplyForm optional profile (T-2481)", () => {
  async function fill(fields: Record<string, string>) {
    const user = userEvent.setup();
    render(<ApplyForm token="t" />);
    await user.type(screen.getByLabelText(/Your name/), "Deepa");
    await user.type(screen.getByLabelText(/Mobile number/), "9876543210");
    for (const [label, value] of Object.entries(fields)) await user.type(screen.getByLabelText(new RegExp(`^${label}`)), value);
    await user.click(screen.getByRole("button", { name: "Send application" }));
  }

  it("sends the profile, with the CTC typed in rupees sent in paise", async () => {
    await fill({
      "Current location": "Pune",
      Qualification: "B.Com",
      Industry: "BPO",
      "Current company": "Acme",
      "Current CTC": "3,00,000.50",
    });
    expect(mocks.bodies[0]).toMatchObject({
      location: "Pune",
      qualification: "B.Com",
      industry: "BPO",
      currentCompany: "Acme",
      currentCtcPaise: 30000050,
    });
  });

  it("every profile field is optional and is sent as null when left empty", async () => {
    await fill({});
    expect(mocks.bodies[0]).toMatchObject({
      location: null,
      qualification: null,
      industry: null,
      currentCompany: null,
      currentCtcPaise: null,
    });
  });

  it("a CTC of 0 is sent as 0", async () => {
    await fill({ "Current CTC": "0" });
    expect(mocks.bodies[0]?.currentCtcPaise).toBe(0);
  });

  it("a CTC that is not an amount is said by the field and nothing is sent", async () => {
    await fill({ "Current CTC": "3 lakh" });
    expect(mocks.bodies).toEqual([]);
    expect(screen.getByText(/Enter the amount in rupees/)).toBeTruthy();
    expect(screen.getByLabelText(/^Current CTC/).getAttribute("aria-invalid")).toBe("true");
  });
});

it("puts the agency of the link on the page, not a fixed name (T-2508)", () => {
  render(<ApplyPage token="t" />);
  expect(screen.getByText(/^Deepa Staffing · /)).toBeTruthy();
  expect(document.body.textContent).not.toContain("First Attempt");
});

describe("ApplyForm agency questions (T-2511)", () => {
  const product = { id: "product", label: "Product", type: "TEXT", options: [] };
  const deals = { id: "deals", label: "Deals a month", type: "NUMBER", options: [] };

  async function send(typed: Record<string, string>) {
    const user = userEvent.setup();
    render(<ApplyForm token="t" />);
    await user.type(screen.getByLabelText(/Your name/), "Deepa");
    await user.type(screen.getByLabelText(/Mobile number/), "9876543210");
    for (const [label, value] of Object.entries(typed)) await user.type(screen.getByLabelText(new RegExp(`^${label}`)), value);
    await user.click(screen.getByRole("button", { name: "Send application" }));
    return user;
  }

  it("asks them, says they may stay blank, and sends only the answered ones", async () => {
    mocks.customFields = [product, deals];
    await send({ Product: " Home loans " });
    expect(mocks.bodies[0]?.customFields).toEqual({ product: "Home loans" });
  });

  it("all blank still sends the application, with no answers", async () => {
    mocks.customFields = [product, deals];
    render(<ApplyForm token="t" />);
    expect(screen.getByText(/You can leave an additional detail blank/)).toBeTruthy();
    cleanup();
    await send({});
    expect(mocks.bodies).toHaveLength(1);
    expect(mocks.bodies[0]).not.toHaveProperty("customFields");
  });

  it("a number that is not one is said by the field and holds the send until it is fixed", async () => {
    mocks.customFields = [deals];
    const user = await send({ Deals: "ten" });
    expect(screen.getByText("Enter a number for Deals a month.")).toBeTruthy();
    expect(mocks.bodies).toEqual([]);
    await user.clear(screen.getByLabelText(/^Deals/));
    expect(screen.queryByText("Enter a number for Deals a month.")).toBeNull();
    await user.type(screen.getByLabelText(/^Deals/), "10");
    await user.click(screen.getByRole("button", { name: "Send application" }));
    expect(mocks.bodies[0]?.customFields).toEqual({ deals: 10 });
  });

  it("an agency that asks nothing shows no extra part", () => {
    render(<ApplyForm token="t" />);
    expect(screen.queryByText(/additional detail/i)).toBeNull();
  });
});
