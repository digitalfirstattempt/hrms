// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
} from "./sidebar";
import { TooltipProvider } from "./tooltip";

installDomPolyfills();

function mockViewport(mobile: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({ matches: mobile, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
}

beforeEach(() => {
  mockViewport(false);
  document.cookie = "sidebar_state=; max-age=0; path=/";
});
afterEach(cleanup);

function State() {
  const { state, open, openMobile, isMobile } = useSidebar();
  return <p data-testid="state">{`${state}|${open}|${openMobile}|${isMobile}`}</p>;
}

const state = () => screen.getByTestId("state").textContent;
const trigger = () => document.querySelector<HTMLElement>('[data-slot="sidebar-trigger"]') as HTMLElement;

function setup(props: React.ComponentProps<typeof SidebarProvider> = {}, sidebar: React.ComponentProps<typeof Sidebar> = {}) {
  render(
    <TooltipProvider>
      <SidebarProvider {...props}>
        <Sidebar {...sidebar}>
          <SidebarRail />
          <SidebarHeader>Head</SidebarHeader>
          <SidebarContent>Body</SidebarContent>
        </Sidebar>
        <SidebarInset>
          <SidebarTrigger />
          <State />
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>,
  );
  return userEvent.setup();
}

describe("useSidebar", () => {
  it("refuses to be used outside the provider", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<State />)).toThrow("useSidebar must be used within a SidebarProvider.");
    spy.mockRestore();
  });
});

describe("SidebarProvider on desktop", () => {
  it("starts open by default and collapses with the trigger, remembering it in a cookie", async () => {
    const user = setup();
    expect(state()).toBe("expanded|true|false|false");
    await user.click(trigger());
    expect(state()).toBe("collapsed|false|false|false");
    expect(document.cookie).toContain("sidebar_state=false");
    await user.click(trigger());
    expect(state()).toBe("expanded|true|false|false");
    expect(document.cookie).toContain("sidebar_state=true");
  });

  it("can start closed", () => {
    setup({ defaultOpen: false });
    expect(state()).toBe("collapsed|false|false|false");
  });

  it("toggles with Ctrl+B and Cmd+B, and ignores B alone", async () => {
    const user = setup();
    await user.keyboard("b");
    expect(state()).toBe("expanded|true|false|false");
    await user.keyboard("{Control>}b{/Control}");
    expect(state()).toBe("collapsed|false|false|false");
    await user.keyboard("{Meta>}b{/Meta}");
    expect(state()).toBe("expanded|true|false|false");
  });

  it("can be controlled from outside", async () => {
    const onOpenChange = vi.fn();
    const user = setup({ open: true, onOpenChange });
    await user.click(trigger());
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(state()).toBe("expanded|true|false|false");
  });

  it("toggles from the rail too", async () => {
    const user = setup();
    await user.click(screen.getAllByRole("button", { name: "Toggle Sidebar" })[0]);
    expect(state()).toBe("collapsed|false|false|false");
  });

  it("marks its state, side and variant for styling", () => {
    setup({}, { side: "right", variant: "floating", collapsible: "icon" });
    const sidebar = document.querySelector('[data-slot="sidebar"]');
    expect(sidebar?.getAttribute("data-state")).toBe("expanded");
    expect(sidebar?.getAttribute("data-side")).toBe("right");
    expect(sidebar?.getAttribute("data-variant")).toBe("floating");
  });

  it("names the collapse mode only while collapsed", () => {
    setup({ defaultOpen: false }, { collapsible: "icon" });
    expect(document.querySelector('[data-slot="sidebar"]')?.getAttribute("data-collapsible")).toBe("icon");
  });

  it("renders a plain panel that never collapses for collapsible none", () => {
    setup({}, { collapsible: "none" });
    expect(document.querySelector('[data-slot="sidebar-container"]')).toBeNull();
    expect(screen.getByText("Body")).toBeTruthy();
  });

  it("supports the inset variant", () => {
    setup({}, { variant: "inset" });
    expect(document.querySelector('[data-slot="sidebar"]')?.getAttribute("data-variant")).toBe("inset");
  });
});

describe("SidebarProvider on a phone", () => {
  beforeEach(() => mockViewport(true));

  it("keeps the sidebar in a sheet that the trigger opens", async () => {
    const user = setup();
    expect(state()).toBe("expanded|true|false|true");
    expect(screen.queryByText("Body")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(state()).toBe("expanded|true|true|true");
    expect(await screen.findByText("Body")).toBeTruthy();
    expect(screen.getByText("Displays the mobile sidebar.")).toBeTruthy();
  });

  it("toggles the sheet with the keyboard shortcut", async () => {
    const user = setup();
    await user.keyboard("{Control>}b{/Control}");
    expect(state()).toBe("expanded|true|true|true");
  });
});

describe("sidebar parts", () => {
  function menu(props: { collapsed?: boolean; button?: React.ComponentProps<typeof SidebarMenuButton> } = {}) {
    render(
      <TooltipProvider>
        <SidebarProvider defaultOpen={!props.collapsed}>
          <Sidebar collapsible="icon">
            <SidebarInput aria-label="Filter" />
            <SidebarSeparator />
            <SidebarGroup>
              <SidebarGroupLabel>Work</SidebarGroupLabel>
              <SidebarGroupAction aria-label="Add group">+</SidebarGroupAction>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton {...props.button}>Clients</SidebarMenuButton>
                    <SidebarMenuAction showOnHover aria-label="More">…</SidebarMenuAction>
                    <SidebarMenuBadge>3</SidebarMenuBadge>
                    <SidebarMenuSub>
                      <SidebarMenuSubItem>
                        <SidebarMenuSubButton href="/clients/new" isActive size="sm">
                          New
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    </SidebarMenuSub>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuSkeleton showIcon />
                    <SidebarMenuSkeleton />
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
            <SidebarFooter>Foot</SidebarFooter>
          </Sidebar>
        </SidebarProvider>
      </TooltipProvider>,
    );
  }

  it("renders every part with its own data slot", () => {
    menu();
    for (const slot of ["sidebar-input", "sidebar-separator", "sidebar-group", "sidebar-group-label", "sidebar-group-action", "sidebar-group-content", "sidebar-menu", "sidebar-menu-item", "sidebar-menu-button", "sidebar-menu-action", "sidebar-menu-badge", "sidebar-menu-sub", "sidebar-menu-sub-item", "sidebar-menu-skeleton", "sidebar-footer"]) {
      expect(document.querySelector(`[data-slot="${slot}"]`), slot).toBeTruthy();
    }
  });

  it("marks the active button and its size", () => {
    menu({ button: { isActive: true, size: "lg", variant: "outline" } });
    const button = screen.getByRole("button", { name: "Clients" });
    expect(button.getAttribute("data-active")).toBe("true");
    expect(button.getAttribute("data-size")).toBe("lg");
  });

  it("marks the active sub link", () => {
    menu();
    const link = screen.getByRole("link", { name: "New" });
    expect(link.getAttribute("data-active")).toBe("true");
    expect(link.getAttribute("data-size")).toBe("sm");
  });

  it("shows a skeleton icon only when asked", () => {
    menu();
    expect(document.querySelectorAll('[data-sidebar="menu-skeleton-icon"]').length).toBe(1);
    expect(document.querySelectorAll('[data-sidebar="menu-skeleton-text"]').length).toBe(2);
  });

  it("shows a string tooltip beside a collapsed button on hover", async () => {
    menu({ collapsed: true, button: { tooltip: "Clients tip" } });
    await userEvent.setup().hover(screen.getByRole("button", { name: "Clients" }));
    expect((await screen.findAllByText("Clients tip")).length).toBeGreaterThan(0);
  });

  it("takes tooltip props as an object", async () => {
    menu({ collapsed: true, button: { tooltip: { children: "Object tip" } } });
    await userEvent.setup().hover(screen.getByRole("button", { name: "Clients" }));
    expect((await screen.findAllByText("Object tip")).length).toBeGreaterThan(0);
  });

  it("renders its child element with asChild on the menu button, group label, group action, menu action and sub button", () => {
    render(
      <TooltipProvider>
        <SidebarProvider>
          <SidebarGroupLabel asChild>
            <h2>Label</h2>
          </SidebarGroupLabel>
          <SidebarGroupAction asChild>
            <a href="/x">Group action</a>
          </SidebarGroupAction>
          <SidebarMenuButton asChild>
            <a href="/y">Menu link</a>
          </SidebarMenuButton>
          <SidebarMenuAction asChild>
            <a href="/z">Menu action</a>
          </SidebarMenuAction>
          <SidebarMenuSubButton asChild>
            <button type="button">Sub</button>
          </SidebarMenuSubButton>
        </SidebarProvider>
      </TooltipProvider>,
    );
    expect(screen.getByRole("heading", { name: "Label" }).getAttribute("data-slot")).toBe("sidebar-group-label");
    expect(screen.getByRole("link", { name: "Group action" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Menu link" }).getAttribute("data-slot")).toBe("sidebar-menu-button");
    expect(screen.getByRole("link", { name: "Menu action" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sub" }).getAttribute("data-slot")).toBe("sidebar-menu-sub-button");
  });

  it("runs a custom onClick on the trigger as well as toggling", async () => {
    const onClick = vi.fn();
    render(
      <SidebarProvider>
        <SidebarTrigger onClick={onClick} />
        <State />
      </SidebarProvider>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(onClick).toHaveBeenCalled();
    expect(state()).toBe("collapsed|false|false|false");
  });
});
