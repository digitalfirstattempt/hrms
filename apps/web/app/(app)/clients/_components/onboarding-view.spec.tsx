// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { OnboardingInvites } from "./onboarding-invites";
import { OnboardingLinkDialog } from "./onboarding-link-dialog";
import { OnboardingView } from "./onboarding-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mocks = vi.hoisted(() => ({
  role: "BOSS" as string,
  params: new URLSearchParams(),
  setParams: vi.fn(),
  useOnboardingSubmissions: vi.fn(),
  useOnboardingInvites: vi.fn(),
  useRevokeOnboardingInvite: vi.fn(),
  useCreateOnboardingInvite: vi.fn(),
  sheet: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.params, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("./onboarding-queries", () => ({
  useOnboardingSubmissions: mocks.useOnboardingSubmissions,
  useOnboardingInvites: mocks.useOnboardingInvites,
  useRevokeOnboardingInvite: mocks.useRevokeOnboardingInvite,
  useCreateOnboardingInvite: mocks.useCreateOnboardingInvite,
}));
vi.mock("./clients-view-switch", () => ({ ClientsViewSwitch: () => null }));
vi.mock("./onboarding-submission-sheet", () => ({
  OnboardingSubmissionSheet: (p: { id: string | null; onClose: () => void }) => {
    mocks.sheet(p);
    return p.id ? (
      <div>
        submission {p.id}
        <button type="button" onClick={p.onClose}>close submission</button>
      </div>
    ) : null;
  },
}));

let revoke: Mutation;
let createInvite: Mutation;

const submission = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  code: 12,
  companyName: "Deepa Textiles",
  city: "Surat",
  primaryContactName: "Deepa HR",
  documentCount: 3,
  status: "PENDING",
  // 19:00 UTC on 12 Nov is 00:30 on 13 Nov in India
  submittedAt: "2026-11-12T19:00:00.000Z",
  ...over,
});
const invite = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  companyHint: "Deepa Foods",
  state: "OPEN",
  expiresAt: "2026-11-20T04:30:00.000Z",
  createdAt: "2026-11-12T19:00:00.000Z",
  createdBy: { name: "Deepa Manager" },
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 20, ...extra },
  isPending: false,
  error: null,
  isFetching: false,
});

const show = (role = "BOSS", query = "") => {
  mocks.role = role;
  mocks.params = new URLSearchParams(query);
  return render(<OnboardingView />);
};

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  revoke = { mutate: vi.fn(), isPending: false, error: null };
  createInvite = { mutate: vi.fn(), isPending: false, error: null };
  mocks.useRevokeOnboardingInvite.mockReturnValue(revoke);
  mocks.useCreateOnboardingInvite.mockReturnValue(createInvite);
  mocks.useOnboardingSubmissions.mockReturnValue(page([submission()]));
  mocks.useOnboardingInvites.mockReturnValue(page([invite()]));
});
afterEach(cleanup);

describe("OnboardingView access", () => {
  it.each(["TL", "RECRUITER", "ACCOUNTS"])("%s sees No access and never calls the API", (role) => {
    show(role);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.useOnboardingSubmissions).not.toHaveBeenCalled();
  });

  it.each(["BOSS", "MANAGER"])("%s can manage onboarding", (role) => {
    show(role);
    expect(screen.getByText("Client onboarding")).toBeTruthy();
  });
});

describe("OnboardingView submissions", () => {
  it("asks for the page with the URL's search and status", () => {
    show("BOSS", "q=deepa&status=PENDING");
    expect(mocks.useOnboardingSubmissions).toHaveBeenCalledWith({ q: "deepa", status: "PENDING", page: 1, pageSize: 20 });
    cleanup();
    show("BOSS", "status=BAD");
    expect(mocks.useOnboardingSubmissions).toHaveBeenLastCalledWith({ q: undefined, status: undefined, page: 1, pageSize: 20 });
  });

  it("prints the company, code, city, contact, document count, status and India time", () => {
    show();
    const row = within(screen.getAllByRole("row")[1]!);
    expect(row.getByText("Deepa Textiles")).toBeTruthy();
    expect(row.getByText("ONB-0012")).toBeTruthy();
    expect(row.getByText("Surat")).toBeTruthy();
    expect(row.getByText("Deepa HR")).toBeTruthy();
    expect(row.getByText("3")).toBeTruthy();
    expect(row.getByText("Waiting for review")).toBeTruthy();
    expect(row.getByText(/13 Nov/)).toBeTruthy();
  });

  it("handles a submission with no city or contact", () => {
    mocks.useOnboardingSubmissions.mockReturnValue(page([submission({ city: null, primaryContactName: null })]));
    show();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.queryByText("Surat")).toBeNull();
  });

  it("opens and closes a submission through the URL", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Open Deepa Textiles" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ open: "s1" });
    cleanup();
    show("BOSS", "open=s1");
    await user.click(screen.getByRole("button", { name: "close submission" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ open: null });
  });

  it("searches, filters by status and pages", async () => {
    const user = userEvent.setup();
    mocks.useOnboardingSubmissions.mockReturnValue(page([submission()], { total: 45, page: 2 }));
    show("BOSS", "status=PENDING");
    await user.type(screen.getByRole("textbox", { name: "Search submissions" }), "surat{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "surat", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(screen.getByRole("option", { name: "Rejected" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: "REJECTED", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(screen.getByRole("option", { name: "All statuses" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: null, page: null });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: null });
  });

  it("empty (plain and filtered), loading and error states", () => {
    mocks.useOnboardingSubmissions.mockReturnValue(page([]));
    const plain = show();
    expect(screen.getByText("Nothing submitted yet")).toBeTruthy();
    plain.unmount();
    const filtered = show("BOSS", "q=zzz");
    expect(screen.getByText("No submissions match these filters")).toBeTruthy();
    filtered.unmount();
    mocks.useOnboardingSubmissions.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    const loading = show();
    expect(screen.queryByRole("table")).toBeNull();
    loading.unmount();
    mocks.useOnboardingSubmissions.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Submissions failed."]), isFetching: false });
    show();
    expect(screen.getByText(/Submissions failed\./)).toBeTruthy();
  });
});

describe("OnboardingView tabs and new link", () => {
  it("switching tabs resets the filters; the Links tab shows the issued links", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("tab", { name: "Links" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tab: "links", page: null, q: null, status: null, state: null, open: null });
    cleanup();
    show("BOSS", "tab=links");
    expect(screen.getByRole("tab", { name: "Links" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Submissions" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ tab: null, page: null, q: null, status: null, state: null, open: null });
  });

  it("New link opens the dialog", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /New link/ }));
    expect(screen.getByRole("form", { name: "New onboarding link" })).toBeTruthy();
  });
});

describe("OnboardingInvites", () => {
  it("lists the links with state, expiry and who made them in India time; only open ones can be revoked", () => {
    mocks.useOnboardingInvites.mockReturnValue(
      page([invite(), invite({ id: "i2", state: "USED", companyHint: null }), invite({ id: "i3", state: "EXPIRED" }), invite({ id: "i4", state: "REVOKED" })]),
    );
    render(<OnboardingInvites />);
    expect(mocks.useOnboardingInvites).toHaveBeenCalledWith({ state: undefined, page: 1, pageSize: 20 }, true);
    expect(screen.getByText("Not named")).toBeTruthy();
    expect(screen.getAllByText("by Deepa Manager")).toHaveLength(4);
    expect(screen.getAllByText(/13 Nov/).length).toBeGreaterThan(0);
    expect(screen.getByText("Used")).toBeTruthy();
    expect(screen.getByText("Expired")).toBeTruthy();
    expect(screen.getByText("Revoked")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Revoke the link/ })).toHaveLength(1);
  });

  it("filters by state and pages", async () => {
    const user = userEvent.setup();
    mocks.params = new URLSearchParams("state=OPEN");
    mocks.useOnboardingInvites.mockReturnValue(page([invite()], { total: 45, page: 2 }));
    render(<OnboardingInvites />);
    expect(mocks.useOnboardingInvites).toHaveBeenCalledWith({ state: "OPEN", page: 1, pageSize: 20 }, true);
    await user.click(screen.getByRole("combobox", { name: "Filter by link state" }));
    await user.click(screen.getByRole("option", { name: "Revoked" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ state: "REVOKED", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by link state" }));
    await user.click(screen.getByRole("option", { name: "All links" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ state: null, page: null });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: null });
  });

  it("revokes after a confirm with toasts for success and the API error; Cancel keeps the link", async () => {
    const user = userEvent.setup();
    mocks.params = new URLSearchParams();
    render(<OnboardingInvites />);
    await user.click(screen.getByRole("button", { name: "Revoke the link for Deepa Foods" }));
    expect(screen.getByText("Revoke this link?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(revoke.mutate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Revoke the link for Deepa Foods" }));
    await user.click(screen.getByRole("button", { name: "Revoke link" }));
    expect(revoke.mutate).toHaveBeenCalledWith("i1", expect.any(Object));
    const opts = revoke.mutate.mock.calls[0]![1] as { onSuccess: () => void; onError: (e: unknown) => void };
    await act(async () => opts.onError(new ApiError(409, ["Already used."])));
    expect(toast.error).toHaveBeenCalledWith("Already used.");
    await act(async () => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Link revoked.");
  });

  it("names this client when a link has no company hint", async () => {
    const user = userEvent.setup();
    mocks.params = new URLSearchParams();
    mocks.useOnboardingInvites.mockReturnValue(page([invite({ companyHint: null })]));
    render(<OnboardingInvites />);
    await user.click(screen.getByRole("button", { name: "Revoke the link for this client" }));
    expect(screen.getByText("Revoke this link?")).toBeTruthy();
  });

  it("has empty text by filter, a loading state and an error", () => {
    mocks.params = new URLSearchParams();
    mocks.useOnboardingInvites.mockReturnValue(page([]));
    const plain = render(<OnboardingInvites />);
    expect(screen.getByText("No links yet")).toBeTruthy();
    plain.unmount();
    mocks.params = new URLSearchParams("state=USED");
    const filtered = render(<OnboardingInvites />);
    expect(screen.getByText("No links in this state")).toBeTruthy();
    filtered.unmount();
    mocks.useOnboardingInvites.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    const loading = render(<OnboardingInvites />);
    expect(screen.queryByRole("table")).toBeNull();
    loading.unmount();
    mocks.useOnboardingInvites.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Links failed."]), isFetching: false });
    render(<OnboardingInvites />);
    expect(screen.getByText(/Links failed\./)).toBeTruthy();
  });
});

describe("OnboardingLinkDialog", () => {
  const onOpenChange = vi.fn();

  it("renders nothing while closed", () => {
    render(<OnboardingLinkDialog open={false} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("creates a link with the hint and days, then shows it once with the page's origin and copies it", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    render(<OnboardingLinkDialog open onOpenChange={onOpenChange} />);
    expect((screen.getByLabelText("Days it stays open") as HTMLInputElement).value).toBe("14");
    await user.type(screen.getByLabelText(/^Who is it for/), "  Deepa Textiles ");
    fireEvent.change(screen.getByLabelText("Days it stays open"), { target: { value: "30" } });
    await user.click(screen.getByRole("button", { name: "Create link" }));
    expect(createInvite.mutate).toHaveBeenCalledWith({ companyHint: "Deepa Textiles", days: 30 }, expect.any(Object));
    await act(async () => (createInvite.mutate.mock.calls[0]![1] as { onSuccess: (c: unknown) => void }).onSuccess({ token: "tok123" }));
    const link = screen.getByLabelText("Onboarding link") as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/onboard/tok123`);
    await user.click(screen.getByRole("button", { name: "Copy the link" }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/onboard/tok123`);
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends null for an empty hint and leaves days to the API when not a whole positive number", async () => {
    const user = userEvent.setup();
    render(<OnboardingLinkDialog open onOpenChange={onOpenChange} />);
    fireEvent.change(screen.getByLabelText("Days it stays open"), { target: { value: "" } });
    await user.click(screen.getByRole("button", { name: "Create link" }));
    expect(createInvite.mutate.mock.calls[0]![0]).toEqual({ companyHint: null, days: undefined });
  });

  it("toasts when the clipboard refuses", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    render(<OnboardingLinkDialog open onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Create link" }));
    await act(async () => (createInvite.mutate.mock.calls[0]![1] as { onSuccess: (c: unknown) => void }).onSuccess({ token: "tok123" }));
    await user.click(screen.getByRole("button", { name: "Copy the link" }));
    expect(toast.error).toHaveBeenCalledWith("Could not copy. Select the link and copy it by hand.");
  });

  it("shows the API error and the creating state; Cancel closes", async () => {
    createInvite.error = new ApiError(403, ["Only Managers can invite."]);
    createInvite.isPending = true;
    render(<OnboardingLinkDialog open onOpenChange={onOpenChange} />);
    expect(screen.getByText("Only Managers can invite.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Creating…" }).hasAttribute("disabled")).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
