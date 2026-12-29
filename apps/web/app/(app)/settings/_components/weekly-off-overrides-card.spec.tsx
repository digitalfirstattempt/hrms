// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, apiRefused, pageOf, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { WeeklyOffOverridesCard } from "./weekly-off-overrides-card";
import { weekdaysLine } from "./weekday-checks";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const PATH = "/leave-policy/weekly-off-overrides";
const row = (over: Record<string, unknown> = {}) => ({
  id: "w1",
  scopeKind: "DEPARTMENT",
  department: "Sales",
  employeeType: null,
  person: null,
  days: [5],
  reason: "Gulf desk",
  createdByName: "Deepa",
  createdAt: "2026-12-20T04:30:00.000Z",
  archivedAt: null,
  archivedByName: null,
  ...over,
});
const saveButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Save weekly offs" });
const fill = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
  api.POST.mockReset();
});
afterEach(() => cleanup());

describe("weekdaysLine", () => {
  it("names the days Monday first, and an empty set", () => {
    expect(weekdaysLine([0, 6, 5])).toBe("Friday, Saturday, Sunday");
    expect(weekdaysLine([])).toBe("No weekly off");
  });
});

describe("WeeklyOffOverridesCard (T-2331a)", () => {
  it("saves a department's days with the reason, starting from Sunday", async () => {
    answerGets(api.GET, { [PATH]: () => apiOk(pageOf([], 1, 0)) });
    api.POST.mockReturnValue(apiOk(row()));
    renderWithQuery(<WeeklyOffOverridesCard />);
    await screen.findByText(/None yet/);
    expect(saveButton().disabled).toBe(true);
    fill(/^Department/, "Sales");
    fill(/^Reason/, "Gulf desk");
    fireEvent.click(screen.getByLabelText("Sunday"));
    expect(screen.getByText(/no weekly off for these people/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Friday"));
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.POST).toHaveBeenCalledTimes(1));
    expect(api.POST).toHaveBeenCalledWith(PATH, { body: { scopeKind: "DEPARTMENT", department: "Sales", days: [5], reason: "Gulf desk" } });
  });

  it("handles the submit itself, so the browser never leaves the page", () => {
    answerGets(api.GET, { [PATH]: () => apiOk(pageOf([], 1, 0)) });
    api.POST.mockReturnValue(apiOk(row()));
    renderWithQuery(<WeeklyOffOverridesCard />);
    fill(/^Department/, "Sales");
    fill(/^Reason/, "x");
    // `fireEvent` answers false when the event's default was prevented.
    expect(fireEvent.submit(saveButton().form!)).toBe(false);
  });

  it("does not save a week with no working day", async () => {
    answerGets(api.GET, { [PATH]: () => apiOk(pageOf([], 1, 0)) });
    renderWithQuery(<WeeklyOffOverridesCard />);
    fill(/^Department/, "Sales");
    fill(/^Reason/, "x");
    expect(saveButton().disabled).toBe(false);
    for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]) fireEvent.click(screen.getByLabelText(day));
    expect(saveButton().disabled).toBe(true);
    expect(screen.getByText(/must be a working day/)).toBeTruthy();
  });

  it("shows the API's sentence when a save is refused", async () => {
    answerGets(api.GET, { [PATH]: () => apiOk(pageOf([], 1, 0)) });
    api.POST.mockReturnValue(apiRefused(409, "These weekly offs changed at the same time. Try again."));
    renderWithQuery(<WeeklyOffOverridesCard />);
    fill(/^Department/, "Sales");
    fill(/^Reason/, "x");
    fireEvent.click(saveButton());
    expect(await screen.findByText(/changed at the same time/)).toBeTruthy();
  });

  it("removes a row only after a confirm", async () => {
    answerGets(api.GET, { [PATH]: () => apiOk(pageOf([row()], 1, 1)) });
    api.POST.mockReturnValue(apiOk(row({ archivedAt: "2026-12-21T04:30:00.000Z" })));
    renderWithQuery(<WeeklyOffOverridesCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove weekly offs of Department: Sales" }));
    expect(api.POST).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith(`${PATH}/{id}/archive`, { params: { path: { id: "w1" } } }));
  });

  it("reads the history from page 1, with who ended a row and no Remove", async () => {
    answerGets(api.GET, {
      [PATH]: (q) => apiOk(q.archived ? pageOf([row({ days: [], archivedAt: "2026-12-21T04:30:00.000Z", archivedByName: "Deepa" })], 1, 1) : pageOf([row()], 1, 1)),
    });
    renderWithQuery(<WeeklyOffOverridesCard />);
    await screen.findByText("Department: Sales");
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByText(/ended .* by Deepa/)).toBeTruthy();
    expect(screen.getByText("No weekly off")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    expect(queriesTo(api.GET, PATH).at(-1)).toMatchObject({ archived: true, page: 1 });
  });

  it("shows the API's sentence when the list fails", async () => {
    answerGets(api.GET, { [PATH]: () => apiRefused(403, "Only the Owner manages the leave policy.") });
    renderWithQuery(<WeeklyOffOverridesCard />);
    expect(await screen.findByText(/No access|Only the Owner/)).toBeTruthy();
  });
});
