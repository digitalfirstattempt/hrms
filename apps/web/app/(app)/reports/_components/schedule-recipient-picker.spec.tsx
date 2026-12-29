// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SCHEDULE_MAX_RECIPIENTS } from "@fa/shared";
import { useState } from "react";
import { answerGets, apiOk, apiRefused, pageOf, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import type { ScheduleRecipient } from "./schedule-queries";
import { ScheduleRecipientPicker } from "./schedule-recipient-picker";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

const PATH = "/scheduled-reports/recipients";
const person = (n: number) => ({ id: `u${n}`, name: `Deepa ${n}`, role: "MANAGER" }) as ScheduleRecipient;
const people = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => person(from + i));
function Harness({ start = [] }: { start?: ScheduleRecipient[] }) {
  const [chosen, setChosen] = useState(start);
  return <ScheduleRecipientPicker builderReportId="b1" chosen={chosen} onChange={setChosen} />;
}
const tick = (n: number) => screen.findByRole("checkbox", { name: `Send to Deepa ${n}` });

describe("ScheduleRecipientPicker (T-2444b)", () => {
  it("reads small pages for the report and adds the next one", async () => {
    answerGets(api.GET, { [PATH]: (q) => apiOk(q.page === 2 ? pageOf(people(9, 10), 2, 10) : pageOf(people(1, 8), 1, 10)) });
    renderWithQuery(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(await tick(10)).toBeTruthy();
    expect(await tick(1)).toBeTruthy();
    expect(queriesTo(api.GET, PATH)).toEqual([1, 2].map((page) => ({ kind: undefined, builderReportId: "b1", q: undefined, page, pageSize: 8 })));
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("searches on the server and keeps the chosen people as chips", async () => {
    answerGets(api.GET, { [PATH]: (q) => apiOk(q.q ? pageOf([person(42)], 1, 1) : pageOf(people(1, 8), 1, 10)) });
    renderWithQuery(<Harness />);
    fireEvent.click(await tick(2));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search people" }), { target: { value: " deepa 42 " } });
    expect(await tick(42)).toBeTruthy();
    expect(queriesTo(api.GET, PATH).at(-1)).toMatchObject({ q: "deepa 42", page: 1 });
    expect(screen.queryByRole("checkbox", { name: "Send to Deepa 2" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove Deepa 2" }));
    expect(screen.queryByRole("button", { name: "Remove Deepa 2" })).toBeNull();
  });

  it("blocks more ticks at the limit, but not unticking", async () => {
    answerGets(api.GET, { [PATH]: () => apiOk(pageOf([person(1), person(500)], 1, 2)) });
    renderWithQuery(<Harness start={people(1, SCHEDULE_MAX_RECIPIENTS)} />);
    expect(((await tick(500)) as HTMLInputElement).disabled).toBe(true);
    expect(((await tick(1)) as HTMLInputElement).disabled).toBe(false);
  });

  it("says so when there is no one, no match, or the API refuses", async () => {
    answerGets(api.GET, {});
    renderWithQuery(<Harness />);
    expect(await screen.findByText("There is no one you can send reports to yet.")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search people" }), { target: { value: "x" } });
    expect(await screen.findByText("No one matches this search.")).toBeTruthy();
    cleanup();
    answerGets(api.GET, { [PATH]: () => apiRefused(403, "You can't send reports.") });
    renderWithQuery(<Harness />);
    expect(await screen.findByText("You can't send reports.")).toBeTruthy();
  });
});
