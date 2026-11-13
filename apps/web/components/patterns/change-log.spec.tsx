// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { ChangeLog } from "./change-log";

afterEach(cleanup);

const CHANGES = [
  { id: "1", note: "Moved for the client", createdAt: "2026-10-09T19:00:00.000Z", changedBy: { name: "Deepa" } },
  { id: "2", note: null, createdAt: "2026-10-08T10:00:00.000Z", changedBy: { name: "Deepa Rao" } },
];

describe("ChangeLog", () => {
  it("shows what changed, the note, and who and when in India time", () => {
    render(
      <ChangeLog data={{ items: CHANGES }} isPending={false} error={null}>
        {(change) => <span>Change {change.id}</span>}
      </ChangeLog>,
    );
    expect(screen.getByText("Change 1")).toBeTruthy();
    expect(screen.getByText("Change 2")).toBeTruthy();
    expect(screen.getByText("Moved for the client")).toBeTruthy();
    expect(screen.getByText(/Deepa · /).textContent).toContain("10 Oct");
    expect(screen.getAllByRole("listitem").length).toBe(2);
  });

  it("shows a loading line while pending or without data", () => {
    const { rerender } = render(
      <ChangeLog data={undefined} isPending error={null}>
        {() => null}
      </ChangeLog>,
    );
    expect(screen.getByText("Loading…")).toBeTruthy();
    rerender(
      <ChangeLog data={undefined} isPending={false} error={null}>
        {() => null}
      </ChangeLog>,
    );
    expect(screen.getByText("Loading…")).toBeTruthy();
  });

  it("shows the error sentence instead of the list", () => {
    render(
      <ChangeLog data={{ items: CHANGES }} isPending={false} error={new ApiError(403, ["No access to history."])}>
        {() => null}
      </ChangeLog>,
    );
    expect(screen.getByText("No access to history.")).toBeTruthy();
    expect(screen.queryByRole("listitem")).toBeNull();
  });

  it("shows an empty list without rows", () => {
    render(
      <ChangeLog data={{ items: [] }} isPending={false} error={null}>
        {() => null}
      </ChangeLog>,
    );
    expect(screen.getByRole("region", { name: "Change history" })).toBeTruthy();
    expect(screen.queryByRole("listitem")).toBeNull();
  });
});
