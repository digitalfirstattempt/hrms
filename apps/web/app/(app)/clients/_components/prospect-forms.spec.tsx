// @vitest-environment jsdom
import { EMAIL_MESSAGE, PHONE_MESSAGE } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InquiryFormSheet, ProspectFormSheet } from "./prospect-forms";
import type { ClientProspect } from "./prospect-queries";

const mocks = vi.hoisted(() => ({ calls: [] as { kind: string; input: Record<string, unknown> }[] }));
vi.mock("./service-type-options", () => ({ useServiceTypeOptions: () => ["RECRUITMENT", "PAYROLL_STAFFING"] }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./prospect-queries", () => {
  const mutation = (kind: string) => () => ({
    mutate: (input: Record<string, unknown>, options: { onSuccess: (saved: unknown) => void }) => {
      mocks.calls.push({ kind, input });
      options.onSuccess({ company: "Deepa Textiles", assignee: { name: "Deepa" } });
    },
    error: null,
    isPending: false,
  });
  return {
    useCreateProspect: mutation("create"),
    useUpdateProspect: mutation("update"),
    useCreateInquiry: mutation("inquiry"),
    useClientSearch: () => ({ data: undefined, error: null, isPending: false, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: () => undefined }),
  };
});

beforeEach(() => {
  installDomPolyfills();
  mocks.calls = [];
});
afterEach(cleanup);

const stored = {
  id: "p1",
  company: "Deepa Textiles",
  contactName: null,
  // Stand-ins for values saved before the shared rules (T-2441a): an address and a landline they refuse.
  email: "deepa@example",
  phone: "02223456789",
  industry: null,
  location: null,
  source: "MANUAL",
  notes: null,
  clientType: null,
  proposedPayoutBp: null,
  replacementRemarks: null,
  proposalDirection: null,
  followUpDate: null,
} as unknown as ClientProspect;

const replace = async (user: ReturnType<typeof userEvent.setup>, label: RegExp, value: string) => {
  const input = screen.getByLabelText(label);
  await user.clear(input);
  if (value) await user.type(input, value);
};

describe("ProspectFormSheet phone and email (T-2441a)", () => {
  it("shows the shared sentences on add and sends nothing", async () => {
    const user = userEvent.setup();
    render(<ProspectFormSheet prospect={null} open onOpenChange={() => undefined} />);
    await user.type(screen.getByLabelText(/^Company/), "Deepa Textiles");
    await user.type(screen.getByLabelText(/^Email/), "deepa@example");
    await user.type(screen.getByLabelText(/Mobile number/), "98765");
    await user.click(screen.getByRole("button", { name: "Add prospect" }));
    expect(screen.getByText(EMAIL_MESSAGE)).toBeTruthy();
    expect(screen.getByText(PHONE_MESSAGE)).toBeTruthy();
    expect(mocks.calls).toEqual([]);
  });

  it("sends both on add, empty as null", async () => {
    const user = userEvent.setup();
    render(<ProspectFormSheet prospect={null} open onOpenChange={() => undefined} />);
    await user.type(screen.getByLabelText(/^Company/), "Deepa Textiles");
    await user.type(screen.getByLabelText(/Mobile number/), "98765 43210");
    await user.click(screen.getByRole("button", { name: "Add prospect" }));
    expect(mocks.calls[0].kind).toBe("create");
    expect(mocks.calls[0].input).toMatchObject({ email: null, phone: "98765 43210" });
  });

  it("leaves unchanged stored values out on edit, so they never block the save", async () => {
    const user = userEvent.setup();
    render(<ProspectFormSheet prospect={stored} open onOpenChange={() => undefined} />);
    await replace(user, /^Industry/, "BFSI");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.queryByText(EMAIL_MESSAGE)).toBeNull();
    expect(mocks.calls).toHaveLength(1);
    const body = mocks.calls[0].input.body as Record<string, unknown>;
    expect(body).not.toHaveProperty("email");
    expect(body).not.toHaveProperty("phone");
    expect(body.industry).toBe("BFSI");
  });

  it("checks and sends a changed value on edit, and clears one emptied", async () => {
    const user = userEvent.setup();
    render(<ProspectFormSheet prospect={stored} open onOpenChange={() => undefined} />);
    await replace(user, /Mobile number/, "022 2345 6788");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByText(PHONE_MESSAGE)).toBeTruthy();
    expect(mocks.calls).toEqual([]);
    await replace(user, /Mobile number/, "9876543210");
    await replace(user, /^Email/, "");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.calls[0].input.body).toMatchObject({ phone: "9876543210", email: null });
  });
});

describe("InquiryFormSheet phone and email (T-2441a)", () => {
  it("shows the shared sentences and sends nothing, then sends valid values", async () => {
    const user = userEvent.setup();
    render(<InquiryFormSheet open onOpenChange={() => undefined} />);
    await user.type(screen.getByLabelText(/^Name/), "Deepa");
    await user.type(screen.getByLabelText(/^Email/), "deepa@example");
    await user.type(screen.getByLabelText(/^Message/), "Five people");
    await user.click(screen.getByRole("button", { name: /Log inquiry|Save|Send/ }));
    expect(screen.getByText(EMAIL_MESSAGE)).toBeTruthy();
    expect(mocks.calls).toEqual([]);
    await replace(user, /^Email/, "deepa@example.test");
    await user.click(screen.getByRole("button", { name: /Log inquiry|Save|Send/ }));
    expect(mocks.calls[0]).toMatchObject({ kind: "inquiry", input: { email: "deepa@example.test", phone: null } });
  });
});

describe("ProspectFormSheet of a converted prospect (T-2507)", () => {
  it("locks what the client keeps now and leaves it out of the save", async () => {
    const user = userEvent.setup();
    render(<ProspectFormSheet prospect={{ ...stored, clientId: "c1" }} open onOpenChange={() => undefined} />);
    for (const label of [/^Company/, /^Industry/, /^Location/]) {
      expect(screen.getByLabelText<HTMLInputElement>(label).disabled).toBe(true);
    }
    await user.type(screen.getByLabelText(/^Contact person/), "Deepa");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const body = (mocks.calls[0]!.input as { body: Record<string, unknown> }).body;
    expect(body.contactName).toBe("Deepa");
    for (const key of ["company", "industry", "location", "clientType"]) expect(body).not.toHaveProperty(key);
  });

  it("still sends them for a prospect that is not a client", async () => {
    const user = userEvent.setup();
    render(<ProspectFormSheet prospect={{ ...stored, clientId: null }} open onOpenChange={() => undefined} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect((mocks.calls[0]!.input as { body: Record<string, unknown> }).body).toMatchObject({ company: "Deepa Textiles", industry: null, location: null, clientType: null });
  });
});
