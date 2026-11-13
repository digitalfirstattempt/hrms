// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LeadDetailSheet } from "./lead-detail-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean };
const q = vi.hoisted(() => ({ useLead: vi.fn(), useArchiveLead: vi.fn(), useConvertLead: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "MANAGER" }) }));

const lead = (over: Record<string, unknown> = {}) => ({
  id: "l1",
  name: "Deepa One",
  phone: "9876543210",
  email: "d@example.com",
  source: "NAUKRI",
  skills: "Java",
  experienceMonths: 30,
  location: "Pune",
  notes: "Call after 5",
  // 19:00 UTC is 00:30 next day in India
  createdAt: "2026-11-12T19:00:00.000Z",
  owner: { id: "me", name: "Deepa Me" },
  candidate: null,
  archivedAt: null,
  convertedAt: null,
  convertedBy: null,
  ...over,
});

let archive: Mutation;
let convert: Mutation;
const onOpenChange = vi.fn();
const onEdit = vi.fn();
const onAssign = vi.fn();

function show(read: unknown) {
  q.useLead.mockReturnValue(read);
  return render(<LeadDetailSheet leadId="l1" onOpenChange={onOpenChange} onEdit={onEdit} onAssign={onAssign} />);
}
const loaded = (l: unknown) => ({ data: l, error: null });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  archive = { mutate: vi.fn(), isPending: false };
  convert = { mutate: vi.fn(), isPending: false };
  q.useArchiveLead.mockReturnValue(archive);
  q.useConvertLead.mockReturnValue(convert);
});
afterEach(cleanup);

describe("LeadDetailSheet states", () => {
  it("renders nothing while no lead is chosen", () => {
    q.useLead.mockReturnValue(loaded(lead()));
    render(<LeadDetailSheet leadId={null} onOpenChange={onOpenChange} onEdit={onEdit} onAssign={onAssign} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a loading state and an error state", () => {
    const view = show({ data: undefined, error: null });
    expect(screen.getByText("Loading lead")).toBeTruthy();
    view.unmount();
    show({ data: undefined, error: new ApiError(404, ["Lead not found."]) });
    expect(screen.getByText(/Lead not found\./)).toBeTruthy();
  });

  it("prints every field with India time and who added it", () => {
    show(loaded(lead()));
    expect(screen.getByText("Deepa One")).toBeTruthy();
    expect(screen.getByText("Naukri · Pune")).toBeTruthy();
    expect(screen.getByText("9876543210")).toBeTruthy();
    expect(screen.getByText("2.5 yrs")).toBeTruthy();
    expect(screen.getByText(/13 Nov, .* by Deepa Me \(you\)/)).toBeTruthy();
    expect(screen.getByText("Call after 5")).toBeTruthy();
  });

  it("shows dashes and No notes yet for an empty lead, and another person's name", () => {
    show(loaded(lead({ email: null, skills: null, experienceMonths: null, location: null, notes: null, owner: { id: "u3", name: "Deepa Three" } })));
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(4);
    expect(screen.getByText("No notes yet.")).toBeTruthy();
    expect(screen.getByText(/by Deepa Three$/)).toBeTruthy();
  });
});

describe("LeadDetailSheet open lead", () => {
  it("offers convert, assign, edit and archive", async () => {
    const user = userEvent.setup();
    show(loaded(lead()));
    await user.click(screen.getByRole("button", { name: /Assign to requirement/ }));
    expect(onAssign).toHaveBeenCalledWith(expect.objectContaining({ id: "l1" }));
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: "l1" }));
  });

  it("converts after a confirm and toasts the new candidate code", async () => {
    const user = userEvent.setup();
    show(loaded(lead()));
    await user.click(screen.getByRole("button", { name: /Convert to candidate/ }));
    expect(screen.getByText("Convert Deepa One into a candidate?")).toBeTruthy();
    await user.click(screen.getAllByRole("button", { name: "Convert to candidate" }).at(-1)!);
    expect(convert.mutate).toHaveBeenCalledWith("l1", expect.any(Object));
    const opts = convert.mutate.mock.calls[0]![1] as { onSuccess: (l: unknown) => void; onError: (e: unknown) => void };
    opts.onSuccess({ name: "Deepa One", candidate: { code: 12 } });
    expect(toast.success).toHaveBeenCalledWith("Deepa One is now candidate CAND-0012.");
    opts.onSuccess({ name: "Deepa One", candidate: null });
    expect(toast.success).toHaveBeenCalledWith("Deepa One converted.");
    opts.onError(new ApiError(409, ["Phone already a candidate."]));
    expect(toast.error).toHaveBeenCalledWith("Phone already a candidate.");
  });

  it("cancelling the convert confirm sends nothing; a running convert shows Converting", async () => {
    const user = userEvent.setup();
    const view = show(loaded(lead()));
    await user.click(screen.getByRole("button", { name: /Convert to candidate/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(convert.mutate).not.toHaveBeenCalled();
    view.unmount();
    convert.isPending = true;
    show(loaded(lead()));
    await user.click(screen.getByRole("button", { name: /Convert to candidate/ }));
    expect(screen.getByRole("button", { name: "Converting…" }).hasAttribute("disabled")).toBe(true);
  });

  it("archives after a confirm, toasts, closes; shows API errors", async () => {
    const user = userEvent.setup();
    show(loaded(lead()));
    await user.click(screen.getByRole("button", { name: /^Archive/ }));
    expect(screen.getByText(/can no longer be edited or converted/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Archive lead" }));
    const opts = archive.mutate.mock.calls[0]![1] as { onSuccess: (l: unknown) => void; onError: (e: unknown) => void };
    opts.onSuccess({ name: "Deepa One" });
    expect(toast.success).toHaveBeenCalledWith("Deepa One archived.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    opts.onError(new ApiError(403, ["Not yours."]));
    expect(toast.error).toHaveBeenCalledWith("Not yours.");
  });
});

describe("LeadDetailSheet converted and archived leads", () => {
  const converted = (over: Record<string, unknown> = {}) =>
    lead({ candidate: { id: "c1", code: 7 }, convertedAt: "2026-11-13T04:30:00.000Z", convertedBy: { id: "u3", name: "Deepa Three" }, ...over });

  it("a converted lead shows the conversion note, Assign and Archive but no Convert or Edit", async () => {
    const user = userEvent.setup();
    show(loaded(converted()));
    expect(screen.getByText(/Converted into candidate/).textContent).toContain("CAND-0007");
    expect(screen.getByText(/Converted into candidate/).textContent).toContain("13 Nov");
    expect(screen.getByText(/Converted into candidate/).textContent).toContain("Deepa Three");
    expect(screen.queryByRole("button", { name: /Convert to candidate/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Assign to requirement/ }));
    expect(onAssign).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /^Archive/ }));
    expect(screen.getByText(/The candidate it became stays in Candidates/)).toBeTruthy();
  });

  it("names me as the converter", () => {
    show(loaded(converted({ convertedBy: { id: "me", name: "Deepa Me" } })));
    expect(screen.getByText(/Converted into candidate/).textContent).toContain("Deepa Me (you)");
  });

  it("an archived lead has no actions and says when it was archived", () => {
    show(loaded(lead({ archivedAt: "2026-11-13T04:30:00.000Z" })));
    expect(screen.getByText(/Archived on 13 Nov/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Archive|Edit|Convert|Assign/ })).toBeNull();
  });
});
