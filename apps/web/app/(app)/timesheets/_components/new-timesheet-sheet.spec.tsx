// @vitest-environment jsdom
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { NewTimesheetSheet } from "./new-timesheet-sheet";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

describe("NewTimesheetSheet deployment picker (T-2444b)", () => {
  itPagesAndSearches(api.GET, {
    label: "Deployment",
    path: "/deployments",
    row: (n) => ({ id: `d${n}`, employee: { name: `Deepa ${n}` }, client: { name: "Deepa Textiles" }, site: "Pune Plant", startsOn: "2026-10-01", endsOn: null }),
    show: () => renderWithQuery(<NewTimesheetSheet open month="2026-11" onOpenChange={vi.fn()} onCreated={vi.fn()} />),
  });
});
