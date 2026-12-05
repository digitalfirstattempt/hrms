// @vitest-environment jsdom
import { EMAIL_MESSAGE, PHONE_MESSAGE } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ApplyForm } from "./apply-form";

const mocks = vi.hoisted(() => ({ bodies: [] as Record<string, unknown>[] }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("./queries", () => ({
  usePublicJob: () => ({
    isPending: false,
    error: null,
    data: {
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
