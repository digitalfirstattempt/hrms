// @vitest-environment jsdom
import type { PermissionAction, PermissionModule } from "@fa/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Lead } from "./queries";

const mocks = vi.hoisted(() => ({
  /** Actions the Owner blocked for this person, as `module.action`. */
  blocked: [] as string[],
  lead: undefined as unknown,
  convert: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/permissions", async () => {
  const { defaultPermission } = await import("@fa/shared");
  return { useCan: (m: PermissionModule, a: PermissionAction) => !mocks.blocked.includes(`${m}.${a}`) && defaultPermission("TL", m, a) };
});
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "TL" }) }));
vi.mock("./queries", () => ({
  useLead: () => ({ data: mocks.lead, error: null }),
  useArchiveLead: () => ({ mutate: vi.fn(), isPending: false }),
  useConvertLead: () => ({ mutate: mocks.convert, isPending: false }),
}));

import { LeadDetailSheet } from "./lead-detail-sheet";

function lead(over: Partial<Lead> = {}): Lead {
  return {
    id: "l1",
    name: "Deepa",
    phone: "9876543210",
    email: null,
    source: "NAUKRI",
    skills: null,
    experienceMonths: null,
    location: null,
    notes: null,
    owner: { id: "u1", name: "Deepa" },
    candidate: null,
    convertedAt: null,
    convertedBy: null,
    createdAt: "2026-11-14T10:00:00.000Z",
    archivedAt: null,
    ...over,
  } as Lead;
}

beforeEach(() => {
  mocks.blocked = [];
  installDomPolyfills();
  mocks.lead = lead();
  mocks.convert.mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});
afterEach(cleanup);

const openSheet = () => render(<LeadDetailSheet leadId="l1" onOpenChange={() => undefined} onEdit={() => undefined} onAssign={() => undefined} />);

async function openConvertDialog(user: ReturnType<typeof userEvent.setup>) {
  openSheet();
  await user.click(screen.getByRole("button", { name: "Convert to candidate" }));
  return screen.getByRole("dialog", { name: "Convert Deepa into a candidate?" });
}

describe("LeadDetailSheet convert (T-2488)", () => {
  it("says a match the caller can edit is joined and any other match is refused", async () => {
    const user = userEvent.setup();
    const dialog = await openConvertDialog(user);
    expect(dialog.textContent).toContain("A new candidate is yours");
    expect(dialog.textContent).toContain("If the mobile number or email is already a candidate you can work on (edit), the lead joins that candidate and its owner and details stay; any other match is refused.");
  });

  it("names the candidate the lead was saved to, new or linked", async () => {
    mocks.convert.mockImplementation((_id: string, options: { onSuccess: (saved: Lead) => void }) =>
      options.onSuccess(lead({ candidate: { id: "c1", code: 7 }, convertedAt: "2026-11-15T10:00:00.000Z" })),
    );
    const user = userEvent.setup();
    const dialog = await openConvertDialog(user);
    await user.click(within(dialog).getByRole("button", { name: "Convert to candidate" }));
    expect(mocks.convert).toHaveBeenCalledWith("l1", expect.anything());
    expect(toast.success).toHaveBeenCalledWith("Deepa saved to candidate CAND-0007.");
  });

  it("falls back to a plain sentence when the response carries no candidate", async () => {
    mocks.convert.mockImplementation((_id: string, options: { onSuccess: (saved: Lead) => void }) => options.onSuccess(lead()));
    const user = userEvent.setup();
    const dialog = await openConvertDialog(user);
    await user.click(within(dialog).getByRole("button", { name: "Convert to candidate" }));
    expect(toast.success).toHaveBeenCalledWith("Deepa converted.");
  });

  it("shows the API's refusal (a read-only or archived match) and writes no success", async () => {
    mocks.convert.mockImplementation((_id: string, options: { onError: (e: unknown) => void }) =>
      options.onError(new Error("A candidate with this phone number or email already exists.")),
    );
    const user = userEvent.setup();
    const dialog = await openConvertDialog(user);
    await user.click(within(dialog).getByRole("button", { name: "Convert to candidate" }));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("offers no convert once the lead is a candidate", () => {
    mocks.lead = lead({ candidate: { id: "c1", code: 7 }, convertedAt: "2026-11-15T10:00:00.000Z", convertedBy: { id: "u1", name: "Deepa" } } as Partial<Lead>);
    openSheet();
    expect(screen.queryByRole("button", { name: "Convert to candidate" })).toBeNull();
    expect(screen.getByText(/Converted into candidate/).textContent).toContain("CAND-0007");
  });
});

describe("LeadDetailSheet with blocked actions (T-2136)", () => {
  it.each([
    ["leads.edit", ["Edit", "Convert to candidate"]],
    ["candidates.create", ["Convert to candidate"]],
    ["leads.assign", ["Assign to requirement"]],
    ["leads.delete", ["Archive"]],
  ])("hides only what %s blocks", (action, hidden) => {
    mocks.blocked = [action];
    openSheet();
    for (const name of ["Edit", "Convert to candidate", "Assign to requirement", "Archive"])
      expect(screen.queryByRole("button", { name }) === null, name).toBe(hidden.includes(name));
  });
});
