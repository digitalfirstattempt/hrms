// @vitest-environment jsdom
import { EMAIL_MESSAGE, PHONE_MESSAGE } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LeadFormSheet } from "./lead-form-sheet";
import type { Lead } from "./queries";

const mocks = vi.hoisted(() => ({ calls: [] as { kind: string; input: Record<string, unknown> }[] }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./queries", () => {
  const mutation = (kind: string) => () => ({
    mutate: (input: Record<string, unknown>, options: { onSuccess: (saved: unknown) => void }) => {
      mocks.calls.push({ kind, input });
      options.onSuccess({ name: "Deepa" });
    },
    error: null,
    isPending: false,
  });
  return { useCreateLead: mutation("create"), useUpdateLead: mutation("update") };
});

beforeEach(() => {
  installDomPolyfills();
  mocks.calls = [];
});
afterEach(cleanup);

// Stand-ins for values saved before the shared rules (T-2441a).
const stored = { id: "l1", name: "Deepa", phone: "9876543210", email: "deepa@example", source: "NAUKRI", skills: null, experienceMonths: 24, location: null, notes: null } as unknown as Lead;

const open = (lead: Lead | null) => render(<LeadFormSheet lead={lead} open onOpenChange={() => undefined} onSaved={() => undefined} />);
const replace = async (user: ReturnType<typeof userEvent.setup>, label: RegExp, value: string) => {
  await user.clear(screen.getByLabelText(label));
  if (value) await user.type(screen.getByLabelText(label), value);
};

describe("LeadFormSheet phone and email (T-2441a)", () => {
  it("leaves an unchanged stored email and phone out on edit and saves", async () => {
    const user = userEvent.setup();
    open(stored);
    await replace(user, /^Location/, "Pune");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.queryByText(EMAIL_MESSAGE)).toBeNull();
    expect(mocks.calls).toHaveLength(1);
    const body = mocks.calls[0].input.body as Record<string, unknown>;
    expect(body).not.toHaveProperty("email");
    expect(body).not.toHaveProperty("phone");
    expect(body.location).toBe("Pune");
  });

  it("checks a changed email on edit, and sends it once valid", async () => {
    const user = userEvent.setup();
    open(stored);
    await replace(user, /^Email/, "deepa@example.c");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByText(EMAIL_MESSAGE)).toBeTruthy();
    expect(mocks.calls).toEqual([]);
    await replace(user, /^Email/, "deepa@example.test");
    await replace(user, /Mobile number/, "+91 98765 43211");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.calls[0].input.body).toMatchObject({ email: "deepa@example.test", phone: "+91 98765 43211" });
  });

  it("refuses a bad mobile on add with the shared sentence", async () => {
    const user = userEvent.setup();
    open(null);
    await user.type(screen.getByLabelText(/Full name/), "Deepa");
    await user.type(screen.getByLabelText(/Mobile number/), "022 2345 6789");
    await user.click(screen.getByRole("button", { name: "Add lead" }));
    expect(screen.getByText(PHONE_MESSAGE)).toBeTruthy();
    expect(mocks.calls).toEqual([]);
  });

  it("clears an emptied email on edit", async () => {
    const user = userEvent.setup();
    open(stored);
    await replace(user, /^Email/, "");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const body = mocks.calls[0].input.body as Record<string, unknown>;
    expect(body.email).toBeNull();
    expect(body).not.toHaveProperty("phone");
  });
});
