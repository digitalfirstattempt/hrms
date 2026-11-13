// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DayEditor } from "./day-editor";
import type { Timesheet } from "./queries";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useSaveTimesheetDays: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let save: Mutation;

// A deployment that starts on 28 Nov runs 28, 29 and 30 Nov.
const sheet = (over: Record<string, unknown> = {}) =>
  ({
    id: "t1",
    month: "2026-11",
    deployment: { startsOn: "2026-11-28", endsOn: null },
    days: [],
    ...over,
  }) as unknown as Timesheet;

const show = (s = sheet()) => render(<DayEditor sheet={s} />);
const status = (day: string) => screen.getByRole("combobox", { name: `Status on ${day}` });
const hours = (day: string) => screen.getByLabelText(`Hours worked on ${day}`) as HTMLInputElement;
const saveButton = () => screen.getByRole("button", { name: /^Save/ }) as HTMLButtonElement;
const pick = async (user: ReturnType<typeof userEvent.setup>, day: string, option: string) => {
  await user.click(status(day));
  await user.click(screen.getByRole("option", { name: option }));
};
const csv = (text: string) => fireEvent.change(screen.getByLabelText("Import attendance CSV"), { target: { files: [new File([text], "muster.csv", { type: "text/csv" })] } });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  save = { mutate: vi.fn(), isPending: false, error: null };
  q.useSaveTimesheetDays.mockReturnValue(save);
});
afterEach(cleanup);

describe("DayEditor", () => {
  it("shows one row for each day the deployment runs, none recorded, and Save off", () => {
    show();
    expect(screen.getAllByRole("listitem").length).toBe(3);
    expect(screen.getByText("Sat, 28 Nov")).toBeTruthy();
    expect(status("2026-11-28").textContent).toBe("Not recorded");
    expect(hours("2026-11-28").disabled).toBe(true);
    expect(saveButton().textContent).toContain("Save days");
    expect(saveButton().disabled).toBe(true);
  });

  it("cuts the days to the deployment's end date", () => {
    show(sheet({ deployment: { startsOn: "2026-11-02", endsOn: "2026-11-03" } }));
    expect(screen.getAllByRole("listitem").length).toBe(2);
  });

  it("shows saved days with their hours and leaves Save off until something changes", () => {
    show(sheet({ days: [{ day: "2026-11-28", status: "PRESENT", workedMinutes: 450 }] }));
    expect(status("2026-11-28").textContent).toBe("Present");
    expect(hours("2026-11-28").value).toBe("7.5");
    expect(saveButton().disabled).toBe(true);
  });

  it("fills only the empty days as Present, 8h, keeping recorded ones", async () => {
    const user = userEvent.setup();
    show(sheet({ days: [{ day: "2026-11-29", status: "ABSENT", workedMinutes: null }] }));
    await user.click(screen.getByRole("button", { name: "Fill empty days as Present, 8h" }));
    expect(status("2026-11-28").textContent).toBe("Present");
    expect(hours("2026-11-28").value).toBe("8");
    expect(status("2026-11-29").textContent).toBe("Absent");
    expect(saveButton().textContent).toContain("Save 2 days");
  });

  it("saves only the changed days with exact minutes, and null hours for a day that takes none", async () => {
    const user = userEvent.setup();
    show();
    await pick(user, "2026-11-28", "Present");
    await user.type(hours("2026-11-28"), "7.5");
    await pick(user, "2026-11-29", "Absent");
    expect(saveButton().textContent?.trim()).toBe("Save 2 days");
    await user.click(saveButton());
    const [body, opts] = save.mutate.mock.calls[0];
    expect(body).toEqual({
      id: "t1",
      days: [
        { day: "2026-11-28", status: "PRESENT", workedMinutes: 450 },
        { day: "2026-11-29", status: "ABSENT", workedMinutes: null },
      ],
    });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Days saved.");
  });

  it("sends a worked day with no hours typed as null minutes", async () => {
    const user = userEvent.setup();
    show();
    await pick(user, "2026-11-28", "Half day");
    expect(saveButton().textContent?.trim()).toBe("Save 1 day");
    await user.click(saveButton());
    expect(save.mutate.mock.calls[0][0].days).toEqual([{ day: "2026-11-28", status: "HALF_DAY", workedMinutes: null }]);
  });

  it("marks impossible hours invalid and blocks Save", async () => {
    const user = userEvent.setup();
    show();
    await pick(user, "2026-11-28", "Present");
    await user.type(hours("2026-11-28"), "25");
    expect(hours("2026-11-28").getAttribute("aria-invalid")).toBe("true");
    expect(saveButton().disabled).toBe(true);
    await user.clear(hours("2026-11-28"));
    await user.type(hours("2026-11-28"), "abc");
    expect(saveButton().disabled).toBe(true);
    await user.clear(hours("2026-11-28"));
    await user.type(hours("2026-11-28"), "9");
    expect(saveButton().disabled).toBe(false);
  });

  it("clears a day back to Not recorded, which drops it from the save", async () => {
    const user = userEvent.setup();
    show();
    await pick(user, "2026-11-29", "Leave");
    expect(saveButton().textContent?.trim()).toBe("Save 1 day");
    await pick(user, "2026-11-29", "Not recorded");
    expect(saveButton().disabled).toBe(true);
  });

  it("does not offer hours on a holiday", async () => {
    const user = userEvent.setup();
    show();
    await pick(user, "2026-11-30", "Holiday");
    expect(hours("2026-11-30").disabled).toBe(true);
  });

  it("reads a CSV into the rows, listing lines it could not read and days outside the deployment", async () => {
    show();
    csv(["date,status,hours", "2026-11-28,Present,8", "2026-11-29,half day,4", "2026-11-30,Dancing,", "2026-11-05,Present,8", "bad"].join("\n"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("2 days read. Review them, then save."));
    expect(status("2026-11-28").textContent).toBe("Present");
    expect(hours("2026-11-28").value).toBe("8");
    expect(status("2026-11-29").textContent).toBe("Half day");
    expect(hours("2026-11-29").value).toBe("4");
    expect(status("2026-11-30").textContent).toBe("Not recorded");
    expect(screen.getByText(/Line 4: "Dancing" is not a day status\./)).toBeTruthy();
    expect(screen.getByText(/2026-11-05 is outside this month or the deployment's dates\./)).toBeTruthy();
    expect(screen.getByText(/Line 6: enter the date as YYYY-MM-DD\./)).toBeTruthy();
  });

  it("ignores a cancelled file dialog", () => {
    show();
    fireEvent.change(screen.getByLabelText("Import attendance CSV"), { target: { files: [] } });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("opens the file picker from Import CSV", async () => {
    const user = userEvent.setup();
    show();
    const click = vi.spyOn(screen.getByLabelText("Import attendance CSV"), "click");
    await user.click(screen.getByRole("button", { name: /Import CSV/ }));
    expect(click).toHaveBeenCalled();
  });

  it("shows the API's sentence when the save is refused (422) and a pending label", () => {
    save.error = new ApiError(422, ["2026-11-28 is outside the deployment."]);
    save.isPending = true;
    show();
    expect(screen.getByText("2026-11-28 is outside the deployment.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Saving…/ })).toBeTruthy();
  });
});
