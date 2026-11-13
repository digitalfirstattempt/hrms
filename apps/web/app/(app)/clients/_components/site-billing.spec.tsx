// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_BILLING_SITES } from "@fa/shared";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SiteBillingSection } from "./site-billing";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useSiteBilling: vi.fn(), useSiteBillingChanges: vi.fn(), useSetSiteBilling: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./site-billing-queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));

let set: Mutation;

const site = (over: Record<string, unknown> = {}) => ({ site: "Pune plant", costCentre: "CC-1", gstin: "27ABCDE1234F1Z5", address: "Hinjewadi, Pune", taxTreatment: "STANDARD", ...over });
const billing = (over: Record<string, unknown> = {}) => ({ data: { mode: "CONSOLIDATED", warning: null, sites: [site()], ...over }, isPending: false, error: null });
const changes = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, isPending: false, error: null });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  set = { mutate: vi.fn(), isPending: false, error: null };
  q.useSetSiteBilling.mockReturnValue(set);
  q.useSiteBilling.mockReturnValue(billing());
  q.useSiteBillingChanges.mockReturnValue(changes([]));
});
afterEach(cleanup);

describe("SiteBillingSection reading", () => {
  it("prints the mode, each site with cost centre, GSTIN, tax treatment and address", () => {
    render(<SiteBillingSection clientId="c1" isOwner={false} />);
    expect(screen.getByText("One invoice for every site")).toBeTruthy();
    expect(screen.getByText("Pune plant")).toBeTruthy();
    expect(screen.getByText(/Cost centre CC-1/)).toBeTruthy();
    expect(screen.getByText("27ABCDE1234F1Z5")).toBeTruthy();
    expect(screen.getByText(/Taxable at the standard rate/)).toBeTruthy();
    expect(screen.getByText("Hinjewadi, Pune")).toBeTruthy();
    expect(screen.getByText(/minimum billing is charged once/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
  });

  it("a site with no cost centre, GSTIN or address falls back to the client's", () => {
    q.useSiteBilling.mockReturnValue(billing({ sites: [site({ costCentre: null, gstin: null, address: null })] }));
    render(<SiteBillingSection clientId="c1" isOwner={false} />);
    expect(screen.getByText(/Cost centre none/)).toBeTruthy();
    expect(screen.getByText("client's")).toBeTruthy();
  });

  it("says no sites are saved, and shows the API's warning", () => {
    q.useSiteBilling.mockReturnValue(billing({ sites: [], warning: "Two deployments name an unknown site.", mode: "PER_SITE" }));
    render(<SiteBillingSection clientId="c1" isOwner={false} />);
    expect(screen.getByText(/No site details saved/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Two deployments name an unknown site.");
    expect(screen.getByText("One invoice per site")).toBeTruthy();
  });

  it("shows a skeleton while loading and the API error on failure", () => {
    q.useSiteBilling.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = render(<SiteBillingSection clientId="c1" isOwner />);
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
    loading.unmount();
    q.useSiteBilling.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Site billing failed."]) });
    render(<SiteBillingSection clientId="c1" isOwner />);
    expect(screen.getByText(/Site billing failed\./)).toBeTruthy();
  });
});

describe("SiteBillingSection history", () => {
  const change = (over: Record<string, unknown> = {}) => ({
    id: "h1",
    action: "SITE_SET",
    site: "Pune plant",
    fromCostCentre: null,
    toCostCentre: "CC-1",
    fromGstin: null,
    toGstin: "27ABCDE1234F1Z5",
    fromTaxTreatment: "STANDARD",
    toTaxTreatment: "STANDARD",
    toMode: null,
    changedBy: { name: "Deepa Owner" },
    createdAt: "2026-11-12T19:00:00.000Z",
    ...over,
  });

  it("is closed until asked, then words each kind of change with who and India time", async () => {
    const user = userEvent.setup();
    q.useSiteBillingChanges.mockReturnValue(
      changes([
        change(),
        change({ id: "h2", fromTaxTreatment: "STANDARD", toTaxTreatment: "SEZ" }),
        change({ id: "h3", fromTaxTreatment: null, toTaxTreatment: "EXEMPT", fromCostCentre: "OLD", fromGstin: "27AAAAA0000A1Z5" }),
        change({ id: "h4", action: "MODE_SET", toMode: "PER_SITE" }),
        change({ id: "h5", action: "MODE_SET", toMode: null }),
        change({ id: "h6", action: "SITE_REMOVED" }),
      ]),
    );
    render(<SiteBillingSection clientId="c1" isOwner={false} />);
    expect(screen.queryByText(/Deepa Owner/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Site billing history" }));
    expect(screen.getByRole("button", { name: "Hide site billing history" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByText(/Deepa Owner · 13 Nov 2026/)).toHaveLength(6);
    expect(screen.getAllByText(/Pune plant: cost centre none to CC-1, GSTIN client's to 27ABCDE1234F1Z5$/)).toHaveLength(1);
    expect(screen.getByText(/tax treatment taxable at the standard rate to sez unit \(under lut\)/)).toBeTruthy();
    expect(screen.getByText(/cost centre OLD to CC-1, GSTIN 27AAAAA0000A1Z5 to 27ABCDE1234F1Z5, tax treatment taxable at the standard rate to exempt supply/)).toBeTruthy();
    expect(screen.getByText('Billing set to "one invoice per site"')).toBeTruthy();
    expect(screen.getByText('Billing set to "one invoice for every site"')).toBeTruthy();
    expect(screen.getByText("Pune plant: details removed")).toBeTruthy();
  });

  it("has an empty, loading, error and paging state", async () => {
    const user = userEvent.setup();
    const empty = render(<SiteBillingSection clientId="c1" isOwner={false} />);
    await user.click(screen.getByRole("button", { name: "Site billing history" }));
    expect(screen.getByText("No changes yet.")).toBeTruthy();
    empty.unmount();
    q.useSiteBillingChanges.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = render(<SiteBillingSection clientId="c1" isOwner={false} />);
    await user.click(screen.getByRole("button", { name: "Site billing history" }));
    expect(screen.queryByText("No changes yet.")).toBeNull();
    loading.unmount();
    q.useSiteBillingChanges.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["History failed."]) });
    const failed = render(<SiteBillingSection clientId="c1" isOwner={false} />);
    await user.click(screen.getByRole("button", { name: "Site billing history" }));
    expect(screen.getByText(/History failed\./)).toBeTruthy();
    failed.unmount();
    q.useSiteBillingChanges.mockReturnValue(changes([change()], { total: 25 }));
    render(<SiteBillingSection clientId="c1" isOwner={false} />);
    await user.click(screen.getByRole("button", { name: "Site billing history" }));
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useSiteBillingChanges).toHaveBeenLastCalledWith("c1", 2, true);
  });
});

describe("SiteBillingSection editing (Owner)", () => {
  it("edits, adds a site and saves the exact body, trimming blanks to null", async () => {
    const user = userEvent.setup();
    render(<SiteBillingSection clientId="c1" isOwner />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect(screen.getByRole("form", { name: "Billing by site" })).toBeTruthy();
    expect(screen.queryByLabelText("Tax treatment")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Add site/ }));
    const sites = screen.getAllByLabelText(/^Site\s*\*?$/);
    await user.type(sites[sites.length - 1] as HTMLElement, "Delhi hub");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(set.mutate).toHaveBeenCalledWith(
      {
        mode: "CONSOLIDATED",
        sites: [
          { site: "Pune plant", costCentre: "CC-1", gstin: "27ABCDE1234F1Z5", address: "Hinjewadi, Pune", taxTreatment: "STANDARD" },
          { site: "Delhi hub", costCentre: null, gstin: null, address: null, taxTreatment: "STANDARD" },
        ],
      },
      expect.any(Object),
    );
    (set.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Site billing saved.");
  });

  it("per-site mode shows tax treatment per site and sends the choice; switching back sends STANDARD", async () => {
    const user = userEvent.setup();
    q.useSiteBilling.mockReturnValue(billing({ mode: "PER_SITE", sites: [site({ taxTreatment: "EXEMPT" })] }));
    render(<SiteBillingSection clientId="c1" isOwner />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect(screen.getByText(/No GST is charged on this site's invoice/)).toBeTruthy();
    await user.click(screen.getByRole("combobox", { name: /Tax treatment/ }));
    await user.click(screen.getByRole("option", { name: "SEZ unit (under LUT)" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(set.mutate.mock.calls[0]![0]).toMatchObject({ mode: "PER_SITE", sites: [{ taxTreatment: "SEZ" }] });
    await user.click(screen.getByRole("combobox", { name: "Invoices" }));
    await user.click(screen.getByRole("option", { name: "One invoice for every site" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(set.mutate.mock.calls[1]![0]).toMatchObject({ mode: "CONSOLIDATED", sites: [{ taxTreatment: "STANDARD" }] });
  });

  it("switches to per-site mode, edits every field of a site and removes one", async () => {
    const user = userEvent.setup();
    render(<SiteBillingSection clientId="c1" isOwner />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    await user.click(screen.getByRole("combobox", { name: "Invoices" }));
    await user.click(screen.getByRole("option", { name: "One invoice per site" }));
    await user.clear(screen.getByLabelText("Cost centre"));
    await user.type(screen.getByLabelText("Cost centre"), "CC-9");
    await user.clear(screen.getByLabelText("Site GSTIN"));
    await user.type(screen.getByLabelText("Site GSTIN"), "27ZZZZZ9999Z1Z5");
    await user.clear(screen.getByLabelText("Billing address"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(set.mutate.mock.calls[0]![0]).toMatchObject({ mode: "PER_SITE", sites: [{ costCentre: "CC-9", gstin: "27ZZZZZ9999Z1Z5", address: null }] });
    await user.click(screen.getByRole("button", { name: "Remove Pune plant" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(set.mutate.mock.calls[1]![0]).toEqual({ mode: "PER_SITE", sites: [] });
  });

  it("a site with no name saved on the row is removed by its generic label", async () => {
    const user = userEvent.setup();
    render(<SiteBillingSection clientId="c1" isOwner />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    await user.click(screen.getByRole("button", { name: /Add site/ }));
    await user.click(screen.getByRole("button", { name: "Remove site" }));
    expect(screen.queryByRole("button", { name: "Remove site" })).toBeNull();
  });

  it("stops offering Add site at the maximum", async () => {
    const user = userEvent.setup();
    q.useSiteBilling.mockReturnValue(billing({ sites: Array.from({ length: MAX_BILLING_SITES }, (_, i) => site({ site: `Site ${i}` })) }));
    render(<SiteBillingSection clientId="c1" isOwner />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect(screen.queryByRole("button", { name: /Add site/ })).toBeNull();
  });

  it("shows API errors by the site field, the saving state; Cancel leaves the form", async () => {
    const user = userEvent.setup();
    set.error = new ApiError(400, ["Site is required."], undefined, { "sites.0.site": ["Site is required."] });
    set.isPending = true;
    render(<SiteBillingSection clientId="c1" isOwner />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect(screen.getByText("Site is required.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("a site with no optional fields starts empty in the form", async () => {
    const user = userEvent.setup();
    q.useSiteBilling.mockReturnValue(billing({ sites: [site({ costCentre: null, gstin: null, address: null })] }));
    render(<SiteBillingSection clientId="c1" isOwner />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect((screen.getByLabelText("Cost centre") as HTMLInputElement).value).toBe("");
  });
});
