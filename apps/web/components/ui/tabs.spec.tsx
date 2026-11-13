// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";

afterEach(cleanup);

function setup(props: { variant?: "default" | "line"; orientation?: "horizontal" | "vertical" } = {}) {
  render(
    <Tabs defaultValue="one" orientation={props.orientation}>
      <TabsList variant={props.variant}>
        <TabsTrigger value="one">First</TabsTrigger>
        <TabsTrigger value="two">Second</TabsTrigger>
      </TabsList>
      <TabsContent value="one">Panel one</TabsContent>
      <TabsContent value="two">Panel two</TabsContent>
    </Tabs>,
  );
}

describe("Tabs", () => {
  it("shows the default panel and selects its tab", () => {
    setup();
    expect(screen.getByText("Panel one")).toBeTruthy();
    expect(screen.queryByText("Panel two")).toBeNull();
    expect(screen.getByRole("tab", { name: "First" }).getAttribute("aria-selected")).toBe("true");
  });

  it("switches panel when another tab is chosen", async () => {
    setup();
    await userEvent.setup().click(screen.getByRole("tab", { name: "Second" }));
    expect(screen.getByText("Panel two")).toBeTruthy();
    expect(screen.queryByText("Panel one")).toBeNull();
  });

  it("moves between tabs with the arrow keys", async () => {
    setup();
    const user = userEvent.setup();
    screen.getByRole("tab", { name: "First" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Second" }));
  });

  it("marks the list variant and the orientation for styling", () => {
    setup({ variant: "line", orientation: "vertical" });
    expect(screen.getByRole("tablist").getAttribute("data-variant")).toBe("line");
    expect(screen.getByRole("tablist").closest("[data-slot=tabs]")?.getAttribute("data-orientation")).toBe("vertical");
  });

  it("defaults to the default variant, horizontal", () => {
    setup();
    expect(screen.getByRole("tablist").getAttribute("data-variant")).toBe("default");
    expect(screen.getByRole("tablist").closest("[data-slot=tabs]")?.getAttribute("data-orientation")).toBe("horizontal");
  });
});
