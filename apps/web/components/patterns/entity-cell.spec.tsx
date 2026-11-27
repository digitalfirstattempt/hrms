// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EntityCell, initialsOf } from "./entity-cell";
import { RowActions } from "./row-actions";

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("initialsOf", () => {
  it("takes the first letters of the first and last words", () => {
    expect(initialsOf("Deepa Rao")).toBe("DR");
    expect(initialsOf("deepa k rao")).toBe("DR");
  });

  it("takes one letter for one word and ? for no name", () => {
    expect(initialsOf("Deepa")).toBe("D");
    expect(initialsOf("")).toBe("?");
    expect(initialsOf("   ")).toBe("?");
  });
});

describe("EntityCell", () => {
  it("shows initials, the name as a link and the second line", () => {
    render(<EntityCell name="Deepa Rao" href="/candidates/1" secondary="CAND-0001" />);
    expect(screen.getByText("DR")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Deepa Rao" }).getAttribute("href")).toBe("/candidates/1");
    expect(screen.getByText("CAND-0001")).toBeTruthy();
  });

  it("shows a plain name without href and no empty second line", () => {
    const { container } = render(<EntityCell name="Deepa" secondary="" />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Deepa").className).toContain("font-semibold");
    expect(container.querySelectorAll(".text-muted-foreground")).toHaveLength(0);
  });
});

function actions(props: Parameters<typeof RowActions>[0]) {
  return render(
    <TooltipProvider>
      <RowActions {...props} />
    </TooltipProvider>,
  );
}

describe("RowActions", () => {
  it("shows view, edit and archive in that order, named for the row", () => {
    actions({ name: "Deepa", archive: { onClick: () => undefined }, view: { href: "/x" }, edit: { onClick: () => undefined } });
    const labels = [...document.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label"));
    expect(labels).toEqual(["View Deepa", "Edit Deepa", "Archive Deepa"]);
  });

  it("renders a link for href and a button for onClick", async () => {
    const onEdit = vi.fn();
    actions({ name: "Deepa", view: { href: "/candidates/1" }, edit: { onClick: onEdit } });
    expect(screen.getByRole("link", { name: "View Deepa" }).getAttribute("href")).toBe("/candidates/1");
    await userEvent.setup().click(screen.getByRole("button", { name: "Edit Deepa" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Archive Deepa" })).toBeNull();
  });

  it("shows a tooltip with the verb on focus", async () => {
    actions({ name: "Deepa", archive: { onClick: () => undefined } });
    await userEvent.setup().tab();
    expect((await screen.findAllByText("Archive")).length).toBeGreaterThan(0);
  });

  it("renders nothing with no action", () => {
    const { container } = actions({ name: "Deepa" });
    expect(container.innerHTML).toBe("");
  });
});
