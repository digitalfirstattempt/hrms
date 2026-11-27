// @vitest-environment jsdom
import type { Role } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Vendor, VendorDraft } from "./queries";
import { VendorNewPage } from "./vendor-new-page";

const mocks = vi.hoisted(() => ({
  role: "MANAGER" as Role,
  search: "",
  push: vi.fn(),
  useVendorDraft: vi.fn(),
  beforeUnload: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", name: "Deepa", role: mocks.role }) }));
vi.mock("@/lib/before-unload", () => ({ useBeforeUnload: mocks.beforeUnload }));
vi.mock("./queries", () => ({ useVendorDraft: mocks.useVendorDraft }));
// The form has its own spec; here it is a stub that exposes the page's callbacks.
vi.mock("./vendor-form", () => ({
  VendorForm: (props: {
    draft: VendorDraft | null;
    onCancel: () => void;
    onSaved: (vendor: Vendor) => void;
    onBack?: (href: string) => void;
    onDirty?: (dirty: boolean) => void;
    backLink?: { label: string; href: string };
  }) => (
    <div>
      <p>Vendor form {props.draft ? `from draft ${props.draft.id}` : "empty"}</p>
      {props.backLink && <p>Back link {props.backLink.href}</p>}
      <button type="button" onClick={() => props.onDirty?.(true)}>
        Type
      </button>
      <button type="button" onClick={props.onCancel}>
        Cancel
      </button>
      <button type="button" onClick={() => props.onBack?.("/vendors")}>
        Back
      </button>
      <button type="button" onClick={() => props.onSaved({ id: "v9", name: "Deepa Staffing" } as Vendor)}>
        Save
      </button>
    </div>
  ),
}));

const draft = (state: VendorDraft["state"]) => ({ id: "d1", state, step: 1, data: {} }) as VendorDraft;
const loaded = (data: VendorDraft | undefined, error: Error | null = null, refetch = vi.fn()) => ({ data, error, refetch });

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "MANAGER";
  mocks.search = "";
  mocks.push.mockReset();
  mocks.beforeUnload.mockReset();
  mocks.useVendorDraft.mockReset();
  mocks.useVendorDraft.mockReturnValue(loaded(undefined));
});
afterEach(cleanup);

describe("VendorNewPage access", () => {
  it.each(["RECRUITER", "TL", "ACCOUNTS"] as const)("shows No access to %s", (role) => {
    mocks.role = role;
    render(<VendorNewPage />);
    expect(screen.getByRole("heading", { name: "No access" })).toBeTruthy();
    expect(screen.queryByText(/Vendor form/)).toBeNull();
  });
});

describe("VendorNewPage without a draft", () => {
  it("shows an empty form and asks for no draft", () => {
    render(<VendorNewPage />);
    expect(screen.getByText("Vendor form empty")).toBeTruthy();
    expect(mocks.useVendorDraft).toHaveBeenCalledWith(null);
  });

  it("goes to the list with the new vendor open after save", async () => {
    const user = userEvent.setup();
    render(<VendorNewPage />);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.push).toHaveBeenCalledWith("/vendors?open=v9");
  });

  it("returns to the onboarding tracker when it started there", async () => {
    mocks.search = "from=onboarding";
    const user = userEvent.setup();
    render(<VendorNewPage />);
    expect(screen.getByText("Back link /vendors/onboarding")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.push).toHaveBeenCalledWith("/vendors/onboarding");
  });

  it("asks before Cancel or Back throw typed text away and guards the browser close (T-2386b)", async () => {
    const user = userEvent.setup();
    render(<VendorNewPage />);
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(false);
    await user.click(screen.getByRole("button", { name: "Type" }));
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(true);
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(mocks.push).toHaveBeenCalledWith("/vendors");
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(false);
  });
});

describe("VendorNewPage with ?draft", () => {
  it("loads the open draft into the form", () => {
    mocks.search = "draft=d1";
    mocks.useVendorDraft.mockReturnValue(loaded(draft("OPEN")));
    render(<VendorNewPage />);
    expect(mocks.useVendorDraft).toHaveBeenCalledWith("d1");
    expect(screen.getByText("Vendor form from draft d1")).toBeTruthy();
  });

  it("shows nothing of the form while the draft loads", () => {
    mocks.search = "draft=d1";
    render(<VendorNewPage />);
    expect(screen.queryByText(/Vendor form/)).toBeNull();
  });

  it("shows the API's sentence and Try again when the draft fails to load", async () => {
    mocks.search = "draft=d1";
    const refetch = vi.fn();
    mocks.useVendorDraft.mockReturnValue(loaded(undefined, new ApiError(404, ["Draft not found."]), refetch));
    const user = userEvent.setup();
    render(<VendorNewPage />);
    expect(screen.getByText("Draft not found.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it.each([
    ["SUBMITTED", "This draft was already added"],
    ["DISCARDED", "This draft was discarded"],
    ["EXPIRED", "This draft has expired"],
  ] as const)("shows a %s draft as ended, with a link back to the list, not the form (T-2386b)", (state, title) => {
    mocks.search = "draft=d1";
    mocks.useVendorDraft.mockReturnValue(loaded(draft(state)));
    render(<VendorNewPage />);
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    expect(screen.queryByText(/Vendor form/)).toBeNull();
    expect(screen.getByRole("link", { name: "Back to vendors" }).getAttribute("href")).toBe("/vendors");
  });

  it("links an ended draft back to onboarding when it started there", () => {
    mocks.search = "draft=d1&from=onboarding";
    mocks.useVendorDraft.mockReturnValue(loaded(draft("EXPIRED")));
    render(<VendorNewPage />);
    expect(screen.getByRole("link", { name: "Back to onboarding" }).getAttribute("href")).toBe("/vendors/onboarding");
  });

  it("keeps the form once loaded when a refetch after the add says SUBMITTED", () => {
    mocks.search = "draft=d1";
    mocks.useVendorDraft.mockReturnValue(loaded(draft("OPEN")));
    const { rerender } = render(<VendorNewPage />);
    mocks.useVendorDraft.mockReturnValue(loaded(draft("SUBMITTED")));
    rerender(<VendorNewPage />);
    expect(screen.getByText("Vendor form from draft d1")).toBeTruthy();
  });
});
