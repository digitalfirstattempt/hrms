// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupText, InputGroupTextarea } from "./input-group";

afterEach(cleanup);

describe("InputGroup", () => {
  it("groups an input with its addons", () => {
    render(
      <InputGroup>
        <InputGroupAddon>
          <InputGroupText>Rs</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput aria-label="Amount" />
      </InputGroup>,
    );
    expect(screen.getAllByRole("group").length).toBe(2);
    expect(screen.getByText("Rs")).toBeTruthy();
    expect(screen.getByLabelText("Amount").getAttribute("data-slot")).toBe("input-group-control");
  });

  it("focuses the input when the addon is clicked", async () => {
    render(
      <InputGroup>
        <InputGroupAddon data-testid="addon">
          <InputGroupText>Rs</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput aria-label="Amount" />
      </InputGroup>,
    );
    await userEvent.setup().click(screen.getByText("Rs"));
    expect(document.activeElement).toBe(screen.getByLabelText("Amount"));
  });

  it("does not steal focus when a button in the addon is clicked, and runs the button's click", async () => {
    const onClick = vi.fn();
    render(
      <InputGroup>
        <InputGroupInput aria-label="Search" />
        <InputGroupAddon align="inline-end">
          <InputGroupButton onClick={onClick}>Go</InputGroupButton>
        </InputGroupAddon>
      </InputGroup>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Go" }));
    expect(onClick).toHaveBeenCalled();
    expect(document.activeElement).not.toBe(screen.getByLabelText("Search"));
  });

  it.each(["inline-start", "inline-end", "block-start", "block-end"] as const)("marks the %s alignment", (align) => {
    render(<InputGroupAddon align={align}>x</InputGroupAddon>);
    expect(screen.getByText("x").getAttribute("data-align")).toBe(align);
  });

  it("makes its button a non-submitting ghost button by default, and honours type, variant and size", () => {
    const { rerender } = render(<InputGroupButton>Go</InputGroupButton>);
    const button = screen.getByRole("button", { name: "Go" }) as HTMLButtonElement;
    expect(button.type).toBe("button");
    expect(button.getAttribute("data-size")).toBe("xs");
    rerender(
      <InputGroupButton type="submit" variant="outline" size="icon-sm">
        Go
      </InputGroupButton>,
    );
    expect((screen.getByRole("button", { name: "Go" }) as HTMLButtonElement).type).toBe("submit");
    expect(screen.getByRole("button", { name: "Go" }).getAttribute("data-size")).toBe("icon-sm");
  });

  it("supports a textarea control", () => {
    render(
      <InputGroup>
        <InputGroupTextarea aria-label="Note" />
      </InputGroup>,
    );
    expect(screen.getByLabelText("Note").tagName).toBe("TEXTAREA");
  });
});
