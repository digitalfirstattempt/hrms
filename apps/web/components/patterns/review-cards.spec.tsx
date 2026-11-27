// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReviewCards, reviewNote, type ReviewSection } from "./review-cards";

afterEach(cleanup);

const SECTIONS: ReviewSection[] = [
  {
    key: "agency",
    title: "Agency details",
    step: 0,
    rows: [
      { label: "Agency name", value: "Deepa Staffing" },
      { label: "Email", value: null },
      { label: "GSTIN", value: "" },
    ],
  },
  { key: "terms", title: "Limits and payout", step: 2, rows: [{ label: "Payout", value: "8.33% of CTC" }] },
];

describe("reviewNote", () => {
  it("says everything is complete when nothing is missing", () => {
    expect(reviewNote([])).toEqual({ complete: true, text: "All required information has been completed." });
  });

  it("lists what is missing, one or several", () => {
    expect(reviewNote(["Agency: Enter the city."])).toEqual({ complete: false, text: "Still missing: Agency: Enter the city." });
    expect(reviewNote(["A", "B"]).text).toBe("Still missing: A; B");
  });
});

describe("ReviewCards", () => {
  it("shows a card per step with its rows, empty values as Not stated", () => {
    render(<ReviewCards sections={SECTIONS} onEdit={vi.fn()} missing={[]} />);
    const agency = screen.getByRole("region", { name: "Agency details" });
    expect(within(agency).getByText("Deepa Staffing")).toBeTruthy();
    expect(within(agency).getAllByText("Not stated")).toHaveLength(2);
    expect(screen.getByRole("region", { name: "Limits and payout" })).toBeTruthy();
  });

  it("calls onEdit with the step of the card whose Edit is pressed", async () => {
    const onEdit = vi.fn();
    const user = userEvent.setup();
    render(<ReviewCards sections={SECTIONS} onEdit={onEdit} missing={[]} />);
    await user.click(screen.getByRole("button", { name: "Edit Limits and payout" }));
    expect(onEdit).toHaveBeenCalledWith(2);
    await user.click(screen.getByRole("button", { name: "Edit Agency details" }));
    expect(onEdit).toHaveBeenLastCalledWith(0);
    expect(onEdit).toHaveBeenCalledTimes(2);
  });

  it("shows the all-complete note when nothing is missing", () => {
    render(<ReviewCards sections={SECTIONS} onEdit={vi.fn()} missing={[]} />);
    expect(screen.getByText("All required information has been completed.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows what is missing as a warning instead", () => {
    render(<ReviewCards sections={SECTIONS} onEdit={vi.fn()} missing={["Agency: Enter the city."]} />);
    expect(screen.getByRole("alert").textContent).toBe("Still missing: Agency: Enter the city.");
    expect(screen.queryByText("All required information has been completed.")).toBeNull();
  });

  it("shows the Next step box with its time, and none without next", () => {
    render(<ReviewCards sections={SECTIONS} onEdit={vi.fn()} missing={[]} next={{ text: "The vendor is added.", time: "Ready at once." }} />);
    expect(screen.getByText("Next step")).toBeTruthy();
    expect(screen.getByText("The vendor is added.")).toBeTruthy();
    expect(screen.getByText("Ready at once.")).toBeTruthy();
    cleanup();
    render(<ReviewCards sections={SECTIONS} onEdit={vi.fn()} missing={[]} next={{ text: "Saved." }} />);
    expect(screen.getByText("Saved.")).toBeTruthy();
    cleanup();
    render(<ReviewCards sections={SECTIONS} onEdit={vi.fn()} missing={[]} />);
    expect(screen.queryByText("Next step")).toBeNull();
  });

  it("renders no cards for no sections but still the note", () => {
    render(<ReviewCards sections={[]} onEdit={vi.fn()} missing={[]} />);
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
    expect(screen.getByText("All required information has been completed.")).toBeTruthy();
  });
});
