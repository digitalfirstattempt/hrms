// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "./sheet";

afterEach(cleanup);

function renderSheet(props: Partial<React.ComponentProps<typeof SheetContent>> = {}) {
  render(
    <Sheet open>
      <SheetContent {...props}>
        <SheetHeader>
          <SheetTitle>Edit client</SheetTitle>
          <SheetDescription>Change the client.</SheetDescription>
        </SheetHeader>
        <SheetBody>Fields</SheetBody>
        <SheetFooter>Actions</SheetFooter>
      </SheetContent>
    </Sheet>,
  );
  return screen.getByRole("dialog");
}

describe("SheetContent", () => {
  it("opens as a centered panel of the md width by default", () => {
    const panel = renderSheet();
    expect(panel.getAttribute("data-side")).toBe("center");
    expect(panel.className).toContain("top-1/2");
    expect(panel.className).toContain("sm:max-w-lg");
    expect(panel.className).toContain("max-h-[calc(100dvh-2rem)]");
  });

  it.each([
    ["sm", "sm:max-w-md"],
    ["lg", "sm:max-w-2xl"],
    ["xl", "sm:max-w-4xl"],
  ] as const)("size %s sets %s", (size, width) => {
    expect(renderSheet({ size }).className).toContain(width);
  });

  it("keeps the edge layout for a bottom sheet and ignores size there", () => {
    const panel = renderSheet({ side: "bottom", size: "xl" });
    expect(panel.getAttribute("data-side")).toBe("bottom");
    expect(panel.className).not.toContain("top-1/2");
    expect(panel.className).not.toContain("sm:max-w-4xl");
  });

  it("names the dialog by its title and has a close button", () => {
    renderSheet();
    expect(screen.getByRole("dialog", { name: "Edit client" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("hides the close button with showCloseButton={false}", () => {
    renderSheet({ showCloseButton: false });
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("renders the body as the scrolling region", () => {
    renderSheet();
    const body = screen.getByText("Fields");
    expect(body.getAttribute("data-slot")).toBe("sheet-body");
    expect(body.className).toContain("overflow-y-auto");
    expect(body.className).toContain("min-h-0");
    // Positions hidden inputs (sr-only file inputs, Radix select/checkbox inputs) inside the body, so they never make
    // the whole panel scroll and push the header out of view.
    expect(body.className).toContain("relative");
  });
});
