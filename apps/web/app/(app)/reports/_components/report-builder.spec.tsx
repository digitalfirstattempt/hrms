// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ReportBuilder } from "./report-builder";

const mocks = vi.hoisted(() => ({ dataset: "", useCustomFields: vi.fn() }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "MANAGER" }) }));
vi.mock("@/lib/custom-field-list", () => ({ useCustomFields: mocks.useCustomFields }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams({ dataset: mocks.dataset }), page: 1, setParams: vi.fn() }) }));
vi.mock("./saved-builder-reports", () => ({ SavedBuilderReports: () => null }));
vi.mock("./schedule-form-sheet", () => ({ ScheduleFormSheet: () => null }));
vi.mock("./queries", () => ({
  useBuilder: () => ({ data: undefined, isPending: true, error: null }),
  useBuilderDownload: () => ({ isPending: false }),
}));
beforeEach(() => {
  installDomPolyfills();
  mocks.useCustomFields.mockReset();
  mocks.useCustomFields.mockReturnValue({ data: { items: [{ id: "f1", label: "Deepa's field" }] } });
});
afterEach(cleanup);

describe("ReportBuilder custom field columns (T-2508)", () => {
  it.each([
    ["CANDIDATES", "CANDIDATE"],
    ["REQUIREMENTS", "REQUIREMENT"],
    ["CLIENTS", "CLIENT"],
    ["VENDORS", "VENDOR"],
  ])("offers the agency's own fields for %s", (dataset, entity) => {
    mocks.dataset = dataset;
    render(<ReportBuilder />);
    expect(mocks.useCustomFields).toHaveBeenCalledWith(entity, true);
    expect(screen.getByRole("checkbox", { name: "Deepa's field" })).toBeTruthy();
  });

  it("offers none for a dataset without custom fields", () => {
    mocks.dataset = "INVOICES";
    render(<ReportBuilder />);
    expect(mocks.useCustomFields).toHaveBeenCalledWith("CANDIDATE", false);
    expect(screen.queryByRole("checkbox", { name: "Deepa's field" })).toBeNull();
  });
});
