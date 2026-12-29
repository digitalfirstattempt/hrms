// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GSTIN_CHECKSUM_MESSAGE, GSTIN_MESSAGE } from "@fa/shared";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SiteBillingSection } from "./site-billing";

const mutate = vi.hoisted(() => vi.fn());
const mocks = vi.hoisted(() => ({ sites: [] as unknown[] }));
vi.mock("./site-billing-queries", () => ({
  useSiteBilling: () => ({ data: { mode: "PER_SITE", sites: mocks.sites, warning: null }, error: null, isPending: false }),
  useSetSiteBilling: () => ({ mutate, isPending: false, error: null }),
  useSiteBillingChanges: () => ({ data: undefined, error: null, isPending: true }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/** A GSTIN with the right shape and a wrong check character, as one saved before the rule. */
const OLD_GSTIN = "27AAPFU0939F1ZA";
const site = (name: string, gstin: string | null) => ({ site: name, costCentre: null, gstin, address: null, taxTreatment: "STANDARD", ratePaise: null, rateBasisPoints: null, rateFrom: null, earlierRates: [] });
const edit = (...sites: unknown[]) => {
  mocks.sites = sites;
  render(<SiteBillingSection clientId="c1" isOwner />);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
};
const gstins = () => screen.getAllByLabelText("Site GSTIN");
const type = (input: HTMLElement | undefined, value: string) => fireEvent.change(input as HTMLElement, { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
const sentGstins = () => (mutate.mock.calls[0]?.[0] as { sites: { gstin: string | null }[] }).sites.map((s) => s.gstin);

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
});
afterEach(cleanup);

describe("SiteBillingSection site GSTIN (T-2441b)", () => {
  it("marks only the changed site whose GSTIN is wrong and sends nothing", () => {
    edit(site("Pune Plant", OLD_GSTIN), site("Nashik", null));
    type(gstins()[1], "27AAPFU0939F1ZB");
    save();
    expect(mutate).not.toHaveBeenCalled();
    expect(document.getElementById("gstin-0-error")).toBeNull();
    expect(document.getElementById("gstin-1-error")?.textContent).toBe(GSTIN_CHECKSUM_MESSAGE);
  });

  it("sends unchanged GSTINs as stored, a new one in capitals and an empty one as null", () => {
    edit(site("Pune Plant", OLD_GSTIN), site("Nashik", null), site("Nagpur", "27AAPFU0939F1ZV"));
    type(gstins()[1], "29aapfu0939f1zr");
    type(gstins()[2], " ");
    save();
    expect(sentGstins()).toEqual([OLD_GSTIN, "29AAPFU0939F1ZR", null]);
  });

  it("finds the stored GSTIN by the site's name as the API does: capitals and spaces do not matter, another name is a new site", () => {
    edit(site("Pune Plant", OLD_GSTIN));
    type(screen.getByLabelText(/^Site\*?$/), " PUNE  plant ");
    save();
    expect(sentGstins()).toEqual([OLD_GSTIN]);
    mutate.mockReset();
    type(screen.getByLabelText(/^Site\*?$/), "Satara");
    save();
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByText(GSTIN_CHECKSUM_MESSAGE)).toBeTruthy();
  });

  it("checks the GSTIN of a site just added, and clears the sentence once it is right", () => {
    edit();
    fireEvent.click(screen.getByRole("button", { name: "Add site" }));
    type(screen.getByLabelText(/^Site\*?$/), "Pune Plant");
    type(gstins()[0], "27AAP");
    save();
    expect(screen.getByText(GSTIN_MESSAGE)).toBeTruthy();
    type(gstins()[0], "27AAPFU0939F1ZV");
    save();
    expect(sentGstins()).toEqual(["27AAPFU0939F1ZV"]);
    expect(screen.queryByText(GSTIN_MESSAGE)).toBeNull();
  });
});
