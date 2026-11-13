// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorsView } from "./vendors-view";

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "BOSS",
  vendors: vi.fn(),
  managers: vi.fn(),
  resume: { mutate: vi.fn() },
  openCreate: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => ({ useVendors: mocks.vendors, useManagerOptions: mocks.managers, useResumeVendorDraft: () => mocks.resume }));
vi.mock("./view-switch", () => ({ VendorsViewSwitch: () => null }));
vi.mock("./vendor-status-badge", () => ({ VendorStatusBadge: ({ status }: { status: string }) => <span>status {status}</span> }));
vi.mock("./vendor-verification-badge", () => ({ VendorVerificationBadge: ({ status }: { status: string }) => <span>verification {status}</span> }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/quick-action", () => ({ useOpenCreateFromUrl: (can: boolean, open: () => void) => mocks.openCreate(can, open) }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/components/patterns/search-box", () => ({
  SearchBox: ({ onSearch }: { onSearch: (v: string) => void }) => (
    <button type="button" onClick={() => onSearch("deepa")}>
      run search
    </button>
  ),
}));
vi.mock("./vendor-form-sheet", () => ({
  VendorFormSheet: ({ vendor, draft, open, onSaved, onOpenChange }: { vendor: { name: string } | null; draft: { id: string } | null; open: boolean; onSaved: (v: { id: string }) => void; onOpenChange: (o: boolean) => void }) =>
    open ? (
      <div>
        <p>
          form {vendor ? `edit ${vendor.name}` : "new"} {draft ? `draft ${draft.id}` : "no draft"}
        </p>
        <button type="button" onClick={() => onSaved({ id: "v9" })}>
          save form
        </button>
        <button type="button" onClick={() => onOpenChange(false)}>
          close form
        </button>
      </div>
    ) : null,
}));
vi.mock("./vendor-drafts-sheet", () => ({
  VendorDraftsSheet: ({ open, onResume }: { open: boolean; onResume: (d: { id: string }) => void }) =>
    open ? (
      <div>
        <p>drafts sheet</p>
        <button type="button" onClick={() => onResume({ id: "d5" })}>
          resume d5
        </button>
      </div>
    ) : null,
}));
vi.mock("./vendor-detail-sheet", () => ({
  VendorDetailSheet: ({ vendorId, onOpenChange, onEdit }: { vendorId: string | null; onOpenChange: (o: boolean) => void; onEdit: (v: { name: string }) => void }) =>
    vendorId ? (
      <div>
        <p>detail {vendorId}</p>
        <button type="button" onClick={() => onEdit({ name: "Deepa Staffing" })}>
          edit from detail
        </button>
        <button type="button" onClick={() => onOpenChange(false)}>
          close detail
        </button>
      </div>
    ) : null,
}));

const vendor = (over: Record<string, unknown> = {}) => ({
  id: "v1",
  code: 4,
  name: "Deepa Staffing",
  contactName: "Deepa",
  contactPhone: "9876543210",
  city: "Pune",
  specialties: [],
  owner: { id: "other", name: "Deepa Manager" },
  candidatesCount: 12,
  payoutKind: null,
  payoutBasisPoints: null,
  payoutFlatPaise: null,
  payoutDays: null,
  payoutDueCount: 0,
  payoutDuePaise: 0,
  status: "ACTIVE",
  verificationStatus: "APPROVED",
  filesWaitingCount: 0,
  documentsDueCount: 0,
  ...over,
});
const page = (items: unknown[]) => ({ items, total: items.length, page: 1, pageSize: 20 });
const ok = (items: unknown[]) => mocks.vendors.mockReturnValue({ data: page(items), isPending: false, error: null, isFetching: false });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "BOSS";
  mocks.managers.mockReturnValue({ data: { items: [{ id: "m1", name: "Deepa Manager" }] } });
  window.history.replaceState(null, "", "/vendors");
  ok([vendor()]);
});
afterEach(cleanup);

describe("VendorsView access and rows", () => {
  it("shows No access to a Recruiter", () => {
    mocks.role = "RECRUITER";
    render(<VendorsView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("prints a vendor row with code, contact, manager and candidates", () => {
    render(<VendorsView />);
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText("9876543210")).toBeTruthy();
    expect(screen.getByText("Pune")).toBeTruthy();
    expect(screen.getByText("Deepa Manager")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("status ACTIVE")).toBeTruthy();
  });

  it("marks the signed-in person's own vendors with (you)", () => {
    ok([vendor({ owner: { id: "me", name: "Deepa Owner" } })]);
    render(<VendorsView />);
    expect(screen.getByText("Deepa Owner (you)")).toBeTruthy();
  });

  it("lists specialties and payout terms, with a dash for none", () => {
    ok([vendor({ specialties: ["IT"], payoutKind: "FLAT", payoutFlatPaise: 5000000, payoutDays: 30 }), vendor({ id: "v2", code: 5 })]);
    render(<VendorsView />);
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
    expect(screen.getByText(/50,000/)).toBeTruthy();
  });

  it("shows the payout due with a payout count", () => {
    ok([vendor({ payoutDueCount: 1, payoutDuePaise: 100000 }), vendor({ id: "v2", code: 5, payoutDueCount: 3, payoutDuePaise: 300000 })]);
    render(<VendorsView />);
    expect(screen.getByText("1 payout")).toBeTruthy();
    expect(screen.getByText("3 payouts")).toBeTruthy();
  });

  it("shows badges for an unapproved review, waiting files and documents due, singular and plural", () => {
    ok([
      vendor({ verificationStatus: "IN_REVIEW", filesWaitingCount: 1, documentsDueCount: 1 }),
      vendor({ id: "v2", code: 5, filesWaitingCount: 4, documentsDueCount: 2 }),
    ]);
    render(<VendorsView />);
    expect(screen.getByText("verification IN_REVIEW")).toBeTruthy();
    expect(screen.getByText("1 file waiting")).toBeTruthy();
    expect(screen.getByText("4 files waiting")).toBeTruthy();
    expect(screen.getByText("1 document due")).toBeTruthy();
    expect(screen.getByText("2 documents due")).toBeTruthy();
    expect(screen.queryAllByText(/verification APPROVED/)).toHaveLength(0);
  });

  it("opens the detail sheet from a row, and edits from there", async () => {
    const user = userEvent.setup();
    render(<VendorsView />);
    await user.click(screen.getByRole("button", { name: /Deepa Staffing/ }));
    expect(screen.getByText("detail v1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "edit from detail" }));
    expect(screen.queryByText("detail v1")).toBeNull();
    expect(screen.getByText("form edit Deepa Staffing no draft")).toBeTruthy();
  });

  it("closes the detail sheet", async () => {
    const user = userEvent.setup();
    render(<VendorsView />);
    await user.click(screen.getByRole("button", { name: /Deepa Staffing/ }));
    await user.click(screen.getByRole("button", { name: "close detail" }));
    expect(screen.queryByText("detail v1")).toBeNull();
  });
});

describe("VendorsView states", () => {
  it("shows a skeleton while loading and the load error", () => {
    mocks.vendors.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    const a = render(<VendorsView />);
    expect(screen.queryByRole("table")).toBeNull();
    a.unmount();
    mocks.vendors.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Vendors failed to load."]), isFetching: false });
    render(<VendorsView />);
    expect(screen.getByText(/Vendors failed to load\./)).toBeTruthy();
  });

  it("an empty list invites the Owner to add one, with an action", () => {
    ok([]);
    render(<VendorsView />);
    expect(screen.getByText("No vendors yet")).toBeTruthy();
    expect(screen.getByText(/Add the partner agencies/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Add vendor/ }).length).toBe(2);
  });

  it("an empty list tells Accounts that vendors appear once added, with no add button", () => {
    mocks.role = "ACCOUNTS";
    ok([]);
    render(<VendorsView />);
    expect(screen.getByText(/Vendors show here once the Owner or a manager adds them/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add vendor|Drafts/ })).toBeNull();
  });

  it("an empty filtered list says to try another filter", () => {
    ok([]);
    mocks.q = new URLSearchParams("q=zzz");
    render(<VendorsView />);
    expect(screen.getByText("No vendors match these filters")).toBeTruthy();
    expect(screen.getByText(/Try another status, specialty, manager or search\./)).toBeTruthy();
  });
});

describe("VendorsView filters", () => {
  it("passes the URL filters to the query", () => {
    mocks.q = new URLSearchParams("q=deepa&status=ACTIVE&specialty=IT&verification=APPROVED&reviewDue=true&manager=m1");
    render(<VendorsView />);
    expect(mocks.vendors).toHaveBeenCalledWith(expect.objectContaining({ q: "deepa", status: "ACTIVE", verification: "APPROVED", reviewDue: true, filesWaiting: undefined, ownerId: "m1" }));
  });

  it("files waiting wins over review due when both are in the URL", () => {
    mocks.q = new URLSearchParams("reviewDue=true&filesWaiting=true");
    render(<VendorsView />);
    expect(mocks.vendors).toHaveBeenCalledWith(expect.objectContaining({ reviewDue: undefined, filesWaiting: true }));
  });

  it("only the Owner's manager filter is sent", () => {
    mocks.role = "MANAGER";
    mocks.q = new URLSearchParams("manager=m1");
    render(<VendorsView />);
    expect(mocks.vendors).toHaveBeenCalledWith(expect.objectContaining({ ownerId: undefined }));
    expect(screen.queryByRole("combobox", { name: "Filter by manager" })).toBeNull();
    expect(mocks.managers).toHaveBeenCalledWith(false);
  });

  it("ignores values that are not real", () => {
    mocks.q = new URLSearchParams("status=NOPE&specialty=NOPE&verification=NOPE");
    render(<VendorsView />);
    expect(mocks.vendors).toHaveBeenCalledWith(expect.objectContaining({ status: undefined, specialty: undefined, verification: undefined }));
  });

  it("writes search and each select to the URL", async () => {
    const user = userEvent.setup();
    render(<VendorsView />);
    await user.click(screen.getByRole("button", { name: "run search" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    const pick = async (label: string, index: number) => {
      await user.click(screen.getByRole("combobox", { name: label }));
      const options = await screen.findAllByRole("option");
      await user.click(options[index]);
    };
    await pick("Filter by status", 1);
    expect(mocks.setParams).toHaveBeenCalledWith({ status: expect.any(String), page: null });
    await pick("Filter by onboarding review", 1);
    expect(mocks.setParams).toHaveBeenCalledWith({ verification: expect.any(String), page: null });
    await pick("Filter by specialty", 1);
    expect(mocks.setParams).toHaveBeenCalledWith({ specialty: expect.any(String), page: null });
    await pick("Filter by manager", 2);
    expect(mocks.setParams).toHaveBeenCalledWith({ manager: expect.any(String), page: null });
  });

  it("the document review select sets one of its two keys", async () => {
    const user = userEvent.setup();
    render(<VendorsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by document review" }));
    await user.click(await screen.findByRole("option", { name: "Review due or expired" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ reviewDue: "true", filesWaiting: null, page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by document review" }));
    await user.click(await screen.findByRole("option", { name: "Files waiting for review" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ reviewDue: null, filesWaiting: "true", page: null });
  });

  it("clears each filter with its All option", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("status=ACTIVE&verification=APPROVED&specialty=IT&manager=m1&filesWaiting=true");
    render(<VendorsView />);
    const clear = async (label: string, option: string) => {
      await user.click(screen.getByRole("combobox", { name: label }));
      await user.click(await screen.findByRole("option", { name: option }));
    };
    await clear("Filter by status", "All statuses");
    expect(mocks.setParams).toHaveBeenCalledWith({ status: null, page: null });
    await clear("Filter by onboarding review", "All reviews");
    expect(mocks.setParams).toHaveBeenCalledWith({ verification: null, page: null });
    await clear("Filter by specialty", "All specialties");
    expect(mocks.setParams).toHaveBeenCalledWith({ specialty: null, page: null });
    await clear("Filter by manager", "All managers");
    expect(mocks.setParams).toHaveBeenCalledWith({ manager: null, page: null });
    await clear("Filter by document review", "All documents");
    expect(mocks.setParams).toHaveBeenCalledWith({ reviewDue: null, filesWaiting: null, page: null });
  });
});

describe("VendorsView add, drafts and saving", () => {
  it("Add vendor opens a blank form and a save opens the vendor's sheet", async () => {
    const user = userEvent.setup();
    render(<VendorsView />);
    await user.click(screen.getAllByRole("button", { name: /Add vendor/ })[0]);
    expect(screen.getByText("form new no draft")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "save form" }));
    expect(screen.queryByText(/^form /)).toBeNull();
    expect(screen.getByText("detail v9")).toBeTruthy();
  });

  it("closing the form drops it", async () => {
    const user = userEvent.setup();
    render(<VendorsView />);
    await user.click(screen.getAllByRole("button", { name: /Add vendor/ })[0]);
    await user.click(screen.getByRole("button", { name: "close form" }));
    expect(screen.queryByText(/^form /)).toBeNull();
  });

  it("resuming a draft from the drafts sheet opens the form on it", async () => {
    const user = userEvent.setup();
    render(<VendorsView />);
    await user.click(screen.getByRole("button", { name: /Drafts/ }));
    expect(screen.getByText("drafts sheet")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "resume d5" }));
    expect(screen.queryByText("drafts sheet")).toBeNull();
    expect(screen.getByText("form new draft d5")).toBeTruthy();
  });

  it("a ?new quick action opens the add form through the hook", () => {
    render(<VendorsView />);
    expect(mocks.openCreate).toHaveBeenCalledWith(true, expect.any(Function));
    act(() => mocks.openCreate.mock.calls[0][1]());
    expect(screen.getByText("form new no draft")).toBeTruthy();
  });

  it("Accounts cannot add, and its quick action is off", () => {
    mocks.role = "ACCOUNTS";
    render(<VendorsView />);
    expect(mocks.openCreate).toHaveBeenCalledWith(false, expect.any(Function));
  });
});

describe("VendorsView resume link", () => {
  it("redeems a #resume token once, strips it from the bar and opens the draft", () => {
    window.history.replaceState(null, "", "/vendors#resume=tok1");
    render(<VendorsView />);
    expect(window.location.hash).toBe("");
    expect(mocks.resume.mutate).toHaveBeenCalledWith({ token: "tok1" }, expect.anything());
    act(() => mocks.resume.mutate.mock.calls[0][1].onSuccess({ id: "d7" }));
    expect(screen.getByText("form new draft d7")).toBeTruthy();
  });

  it("toasts the API's message when the link is refused", () => {
    window.history.replaceState(null, "", "/vendors#resume=tok2");
    render(<VendorsView />);
    mocks.resume.mutate.mock.calls[0][1].onError(new Error("This link has expired."));
    expect(mocks.toast.error).toHaveBeenCalledWith("This link has expired.");
  });

  it("redeems a link that arrives after load through hashchange, but not the same token twice", () => {
    render(<VendorsView />);
    expect(mocks.resume.mutate).not.toHaveBeenCalled();
    act(() => {
      window.history.replaceState(null, "", "/vendors#resume=tok3");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(mocks.resume.mutate).toHaveBeenCalledTimes(1);
    act(() => {
      window.history.replaceState(null, "", "/vendors#resume=tok3");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(mocks.resume.mutate).toHaveBeenCalledTimes(1);
  });

  it("removes the token for a role that may not write, without redeeming it", () => {
    mocks.role = "ACCOUNTS";
    window.history.replaceState(null, "", "/vendors#resume=tok4");
    render(<VendorsView />);
    expect(window.location.hash).toBe("");
    expect(mocks.resume.mutate).not.toHaveBeenCalled();
  });

  it("ignores a fragment that is not a resume link", () => {
    window.history.replaceState(null, "", "/vendors#other=1");
    render(<VendorsView />);
    expect(window.location.hash).toBe("#other=1");
    expect(mocks.resume.mutate).not.toHaveBeenCalled();
  });
});
