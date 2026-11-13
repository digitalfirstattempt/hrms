// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { OrgTree } from "./org-tree";
import type { OrgNode } from "./queries";

const node = (id: string, name: string, role: OrgNode["role"], reports: OrgNode[] = [], designation: string | null = null): OrgNode =>
  ({ id, name, role, designation, reports }) as unknown as OrgNode;

afterEach(cleanup);

describe("OrgTree", () => {
  it("shows skeletons while loading", () => {
    const { container } = render(<OrgTree isPending error={null} />);
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(4);
  });

  it("shows the API error message when the tree fails to load", () => {
    render(<OrgTree isPending={false} error={new ApiError(500, ["The org tree failed to load."])} />);
    expect(screen.getByText(/The org tree failed to load/)).toBeTruthy();
  });

  it("tells the user to add the first employee when the tree is empty or missing", () => {
    const { rerender } = render(<OrgTree tree={[]} isPending={false} error={null} />);
    expect(screen.getByText("No one here yet")).toBeTruthy();
    rerender(<OrgTree isPending={false} error={null} />);
    expect(screen.getByText("No one here yet")).toBeTruthy();
  });

  it("nests reports under their manager and counts them", () => {
    const tree = [
      node("o", "Deepa Owner", "BOSS", [
        node("m", "Deepa Manager", "MANAGER", [node("r1", "Deepa One", "RECRUITER"), node("r2", "Deepa Two", "RECRUITER", [], "Sourcer")], "Head of ops"),
        node("t", "Deepa Lead", "TL", [node("r3", "Deepa Three", "RECRUITER")]),
      ]),
    ];
    render(<OrgTree tree={tree} isPending={false} error={null} />);
    expect(screen.getByLabelText("Org tree")).toBeTruthy();
    expect(screen.getByText("No designation · 2 reports")).toBeTruthy();
    expect(screen.getByText("Head of ops · 2 reports")).toBeTruthy();
    expect(screen.getByText("No designation · 1 report")).toBeTruthy();
    expect(screen.getByText("Sourcer")).toBeTruthy();
    const under = screen.getByLabelText("Reports to Deepa Manager");
    expect(within(under).getByText("Deepa One")).toBeTruthy();
    expect(within(under).getByText("Deepa Two")).toBeTruthy();
    expect(within(under).queryByText("Deepa Three")).toBeNull();
  });
});
