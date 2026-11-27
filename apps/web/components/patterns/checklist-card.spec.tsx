// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CHECKLIST_STATUS_LABEL, ChecklistCard } from "./checklist-card";

afterEach(cleanup);

describe("ChecklistCard", () => {
  it("has the default title", () => {
    render(<ChecklistCard items={[]} />);
    expect(screen.getByText("Verification & compliance")).toBeTruthy();
  });

  it("takes another title", () => {
    render(<ChecklistCard title="Joining checks" items={[]} />);
    expect(screen.getByText("Joining checks")).toBeTruthy();
  });

  it("shows a note when there is nothing to check", () => {
    render(<ChecklistCard items={[]} />);
    expect(screen.getByText("Nothing to check yet.")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("shows each item with its status word and tone", () => {
    render(
      <ChecklistCard
        items={[
          { label: "Profile", status: "complete" },
          { label: "PAN", status: "verified" },
          { label: "Bank account", status: "pending" },
          { label: "Agreement", status: "missing" },
        ]}
      />,
    );
    expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "ProfileComplete",
      "PANVerified",
      "Bank accountPending",
      "AgreementMissing",
    ]);
    expect(screen.getByText("Complete").className).toContain("text-success");
    expect(screen.getByText("Verified").className).toContain("text-success");
    expect(screen.getByText("Pending").className).toContain("text-warning");
    expect(screen.getByText("Missing").className).toContain("text-danger");
  });

  it("has a label for every status", () => {
    expect(CHECKLIST_STATUS_LABEL).toEqual({ complete: "Complete", verified: "Verified", pending: "Pending", missing: "Missing" });
  });
});
