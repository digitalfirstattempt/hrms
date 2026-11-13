// @vitest-environment jsdom
import type { Role } from "@fa/shared";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Requirement } from "./queries";
import { RequirementDetailSheet } from "./requirement-detail-sheet";

const q = vi.hoisted(() => ({ useRequirement: vi.fn(), useArchiveRequirement: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const me = vi.hoisted(() => ({ role: "BOSS" as Role }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: me.role }) }));

// Each section has its own spec; here they only show that they were drawn and with which flags.
vi.mock("./requirement-assignments", () => ({ RequirementAssignments: (p: { canAssign: boolean }) => <p>assignments canAssign={String(p.canAssign)}</p> }));
vi.mock("./requirement-changes", () => ({ RequirementChanges: () => <p>changes section</p> }));
vi.mock("./requirement-history", () => ({ RequirementHistory: () => <p>history section</p> }));
vi.mock("./prescreen-questions", () => ({ PrescreenQuestions: (p: { canEdit: boolean }) => <p>prescreen canEdit={String(p.canEdit)}</p> }));
vi.mock("./requirement-approval", () => ({ RequirementApproval: (p: { canSubmit: boolean; archived: boolean }) => <p>approval canSubmit={String(p.canSubmit)} archived={String(p.archived)}</p> }));
vi.mock("./requirement-vendor-responses", () => ({ RequirementVendorResponses: () => <p>vendor responses</p> }));
vi.mock("./requirement-vendor-visibility", () => ({ RequirementVendorVisibility: (p: { canEdit: boolean }) => <p>vendor visibility canEdit={String(p.canEdit)}</p> }));
vi.mock("./requirement-visibility-access", () => ({ RequirementVisibilityAccess: () => <p>visibility access</p> }));
vi.mock("../../vendors/_components/broadcast-form-sheet", () => ({
  BroadcastFormSheet: (p: { open: boolean; prefill: { kind: string; job: { id: string; title: string; detail: string } }; onSent: () => void }) =>
    p.open ? (
      <div role="dialog" aria-label="Broadcast">
        <p>kind {p.prefill.kind}</p>
        <p>job {p.prefill.job.title} / {p.prefill.job.detail}</p>
        <button type="button" onClick={p.onSent}>
          Sent
        </button>
      </div>
    ) : null,
}));

const archive = { mutate: vi.fn(), isPending: false };
const onOpenChange = vi.fn();
const onEdit = vi.fn();

const req = (over: Record<string, unknown> = {}) =>
  ({
    id: "r1",
    code: 7,
    title: "Support executive",
    status: "OPEN",
    approvalStatus: "APPROVED",
    priority: "HIGH",
    openings: 4,
    joinedCount: 1,
    filledRule: "OFF",
    autoReopen: true,
    autoStatus: false,
    location: "Pune",
    description: "Night shift",
    feePaise: 2500000,
    publishedToVendors: false,
    createdAt: "2026-11-01T10:00:00.000Z",
    archivedAt: null,
    archivedBy: null,
    client: { id: "c1", name: "Deepa Textiles" },
    assignments: [],
    ...over,
  }) as unknown as Requirement;

const show = (id: string | null = "r1") => render(<RequirementDetailSheet requirementId={id} onOpenChange={onOpenChange} onEdit={onEdit} />);
const load = (r: Requirement | undefined, error: Error | null = null) => q.useRequirement.mockReturnValue({ data: r, error });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  me.role = "BOSS";
  archive.isPending = false;
  q.useArchiveRequirement.mockReturnValue(archive);
  load(req());
});
afterEach(cleanup);

describe("RequirementDetailSheet", () => {
  it("renders nothing without a requirement id", () => {
    show(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a loading state until the requirement arrives", () => {
    load(undefined);
    show();
    expect(screen.getByText("Loading requirement")).toBeTruthy();
  });

  it("shows the API's sentence when the requirement cannot load", () => {
    load(undefined, new ApiError(404, ["Requirement not found."]));
    show();
    expect(screen.getByText("Requirement not found.")).toBeTruthy();
  });

  it("prints the fields, description, code and a Pipeline link for the Owner", () => {
    show();
    expect(screen.getByRole("heading", { name: "Support executive" })).toBeTruthy();
    expect(screen.getByText("Deepa Textiles · Pune", { selector: "[data-slot=sheet-description]" })).toBeTruthy();
    expect(screen.getByText("1 joined of 4")).toBeTruthy();
    expect(screen.getByText("Night shift")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Pipeline/ }).getAttribute("href")).toBe("/requirements/r1");
    expect(screen.getByText("Fee")).toBeTruthy();
    expect(screen.getByText("changes section")).toBeTruthy();
    expect(screen.getByText("history section")).toBeTruthy();
    expect(screen.getByText("assignments canAssign=true")).toBeTruthy();
    expect(screen.getByText("prescreen canEdit=true")).toBeTruthy();
    expect(screen.getByText("approval canSubmit=true archived=false")).toBeTruthy();
    expect(screen.queryByText("visibility access")).toBeNull();
  });

  it("shows Client's fee when the requirement has none, and a dash for a missing location", () => {
    load(req({ feePaise: null, location: null, description: null }));
    show();
    expect(screen.getByText("Client's fee")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByText("No description yet.")).toBeTruthy();
  });

  it("explains the filled rule in words", () => {
    load(req({ filledRule: "CLOSE", autoReopen: true, autoStatus: true }));
    show();
    expect(screen.getByText(/Close it, open it again if a joiner leaves \(set by this rule now\)/)).toBeTruthy();
  });

  it("opens the visibility access panel once the Owner has published the job", () => {
    load(req({ publishedToVendors: true }));
    show();
    expect(screen.getByText("visibility access")).toBeTruthy();
  });

  it("hands the requirement to the edit form", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }));
  });

  it("asks before archiving, then archives, toasts and closes", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /^Archive$/ }));
    expect(screen.getByText("Archive Support executive?")).toBeTruthy();
    expect(archive.mutate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Archive requirement" }));
    expect(archive.mutate.mock.calls[0]?.[0]).toBe("r1");
    const options = archive.mutate.mock.calls[0]?.[1] as { onSuccess: (r: { title: string }) => void };
    act(() => options.onSuccess({ title: "Support executive" }));
    expect(toast.success).toHaveBeenCalledWith("Support executive archived.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API's sentence in a toast when archiving is refused", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /^Archive$/ }));
    await user.click(screen.getByRole("button", { name: "Archive requirement" }));
    const options = archive.mutate.mock.calls[0]?.[1] as { onError: (e: Error) => void };
    act(() => options.onError(new ApiError(409, ["Candidates are still in the pipeline."])));
    expect(toast.error).toHaveBeenCalledWith("Candidates are still in the pipeline.");
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("backs out of the archive confirm", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /^Archive$/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(archive.mutate).not.toHaveBeenCalled();
  });

  it("notifies vendors about a new job, with the job prefilled", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Notify vendors/ }));
    expect(screen.getByText("kind NEW_JOB")).toBeTruthy();
    expect(screen.getByText("job Support executive / REQ-0007 · Deepa Textiles")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Sent" }));
    expect(screen.queryByRole("dialog", { name: "Broadcast" })).toBeNull();
  });

  it("calls it an update once published, and a closure once closed", async () => {
    const user = userEvent.setup();
    load(req({ publishedToVendors: true }));
    const view = show();
    await user.click(screen.getByRole("button", { name: /Notify vendors/ }));
    expect(screen.getByText("kind JOB_UPDATED")).toBeTruthy();
    view.unmount();
    load(req({ status: "CLOSED" }));
    show();
    await user.click(screen.getByRole("button", { name: /Notify vendors/ }));
    expect(screen.getByText("kind JOB_CLOSED")).toBeTruthy();
  });

  it("has nothing to announce for a job on hold", () => {
    load(req({ status: "ON_HOLD" }));
    show();
    expect(screen.queryByRole("button", { name: /Notify vendors/ })).toBeNull();
  });

  it("says who archived it and removes the write buttons", () => {
    load(req({ archivedAt: "2026-11-05T10:00:00.000Z", archivedBy: { id: "u1", name: "Deepa Owner" } }));
    show();
    expect(screen.getByText(/Archived on .* by Deepa Owner\. It is hidden from the list/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Archive$/ })).toBeNull();
    expect(screen.getByText("assignments canAssign=false")).toBeTruthy();
    expect(screen.getByText("approval canSubmit=false archived=true")).toBeTruthy();
  });

  it("leaves out who archived it when it is unknown", () => {
    load(req({ archivedAt: "2026-11-05T10:00:00.000Z", archivedBy: null }));
    show();
    expect(screen.getByText(/Archived on [^b]*\. It is hidden/)).toBeTruthy();
  });

  it("gives a Manager the write buttons but the Owner-only nothing extra", () => {
    me.role = "MANAGER";
    show();
    expect(screen.getByRole("button", { name: /Edit/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Notify vendors/ })).toBeTruthy();
  });

  it("lets a Team Lead assign and see the fee and its edit log, but not edit", () => {
    me.role = "TL";
    show();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Notify vendors/ })).toBeNull();
    expect(screen.getByText("assignments canAssign=true")).toBeTruthy();
    expect(screen.getByText("changes section")).toBeTruthy();
    expect(screen.getByText("Fee")).toBeTruthy();
    expect(screen.getByText("history section")).toBeTruthy();
    expect(screen.getByText("prescreen canEdit=false")).toBeTruthy();
  });

  it("gives a Recruiter a read-only sheet with no fee, edit log or assignment trail", () => {
    me.role = "RECRUITER";
    show();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
    expect(screen.queryByText("Fee")).toBeNull();
    expect(screen.queryByText("changes section")).toBeNull();
    expect(screen.queryByText("history section")).toBeNull();
    expect(screen.getByText("assignments canAssign=false")).toBeTruthy();
  });
});
