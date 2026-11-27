"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ROLE_LABEL, navHref, navTrail, type NavItem, type NavSection } from "@fa/shared";
import { ChevronRight, ChevronsUpDown, LogOut, UserRound } from "lucide-react";
import { NAV_ICONS } from "@/components/nav-icons";
import { Logo } from "@/components/shell/logo";
import { useChatUnread } from "@/lib/chat-unread";
import { useAgencyShell } from "@/lib/agency-shell";
import { useCurrentUser, useLogout } from "@/lib/session";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuAction, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton,
  SidebarMenuSubItem, SidebarRail, useSidebar,
} from "@/components/ui/sidebar";

/** The unread count beside the Chat item (T-812); nothing while there is none. */
function ChatBadge() {
  const unread = useChatUnread().data?.total ?? 0;
  if (unread === 0) return null;
  return (
    <SidebarMenuBadge aria-label={`${unread} unread chat messages`} className="rounded-full bg-primary text-primary-foreground ring-2 ring-sidebar">
      {unread > 99 ? "99+" : unread}
    </SidebarMenuBadge>
  );
}

/** Whether the user opened the More section, kept between visits (R-1: closed by default). */
export const MORE_OPEN_KEY = "fa:sidebar:more-open";

function readMoreOpen(): boolean {
  try {
    return window.localStorage.getItem(MORE_OPEN_KEY) === "true";
  } catch {
    return false;
  }
}

function writeMoreOpen(open: boolean) {
  try {
    window.localStorage.setItem(MORE_OPEN_KEY, String(open));
  } catch {
    // Private mode or storage full: the choice lasts until the page reloads.
  }
}

/** Open state that opens again whenever `inside` turns true; `closeOnLeave` also closes it when `inside` turns false. */
function useOpenWhenInside(inside: boolean, initial: boolean, closeOnLeave: boolean) {
  const [open, setOpen] = useState(initial);
  const [wasInside, setWasInside] = useState(inside);
  if (inside !== wasInside) {
    setWasInside(inside);
    if (inside) setOpen(true);
    else if (closeOnLeave) setOpen(false);
  }
  return [open, setOpen] as const;
}

/** True while the desktop sidebar shows icons only: sub-menus and section labels are hidden then. */
function useIconMode() {
  const { state, isMobile } = useSidebar();
  return state === "collapsed" && !isMobile;
}

function NavLink({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = NAV_ICONS[item.icon];
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={active}
        tooltip={item.title}
        className="data-active:bg-sidebar-primary data-active:text-sidebar-primary-foreground"
      >
        <Link href={navHref(item)} onClick={() => setOpenMobile(false)}>
          <Icon />
          <span>{item.title}</span>
        </Link>
      </SidebarMenuButton>
      {item.slug === "chat" && <ChatBadge />}
    </SidebarMenuItem>
  );
}

/**
 * A module with sub-pages (R-2, D-22370): the module links to its first page and the chevron opens its children. It is
 * open while the page is inside it and closed otherwise; in icon mode only the module's icon shows, marked active.
 */
function NavGroup({ item, items, active }: { item: NavItem; items: NavItem[]; active: NavItem | undefined }) {
  const Icon = NAV_ICONS[item.icon];
  const { setOpenMobile } = useSidebar();
  const iconMode = useIconMode();
  const inside = active !== undefined;
  const [open, setOpen] = useOpenWhenInside(inside, inside, true);
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <SidebarMenuItem>
        <SidebarMenuButton
          asChild
          isActive={inside && iconMode}
          tooltip={item.title}
          className="data-active:bg-sidebar-primary data-active:text-sidebar-primary-foreground"
        >
          <Link href={navHref(item)} onClick={() => setOpenMobile(false)}>
            <Icon />
            <span>{item.title}</span>
          </Link>
        </SidebarMenuButton>
        <CollapsibleTrigger asChild>
          <SidebarMenuAction aria-label={`${item.title} pages`} className="data-[state=open]:rotate-90">
            <ChevronRight />
          </SidebarMenuAction>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {items.map((child) => {
              const current = active?.slug === child.slug;
              return (
                <SidebarMenuSubItem key={child.slug}>
                  <SidebarMenuSubButton asChild isActive={current}>
                    <Link href={navHref(child)} onClick={() => setOpenMobile(false)} aria-current={current ? "page" : undefined}>
                      <span>{child.title}</span>
                    </Link>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              );
            })}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

function NavEntries({ items, trail }: { items: NavItem[]; trail: NavItem[] }) {
  const [top, child] = trail;
  return (
    <SidebarMenu>
      {items.map((item) =>
        item.children ? (
          <NavGroup key={item.slug} item={item} items={item.children} active={top?.slug === item.slug ? child : undefined} />
        ) : (
          <NavLink key={item.slug} item={item} active={trail.length === 1 && top?.slug === item.slug} />
        ),
      )}
    </SidebarMenu>
  );
}

/** The More section (R-1): closed by default, open while the page is inside it, and the user's own choice is remembered. */
function MoreSection({ section, trail }: { section: NavSection; trail: NavItem[] }) {
  const inside = section.items.some((i) => i.slug === trail[0]?.slug);
  const iconMode = useIconMode();
  const [open, setOpen] = useOpenWhenInside(inside, inside || readMoreOpen(), false);
  const toggle = (next: boolean) => {
    setOpen(next);
    writeMoreOpen(next);
  };
  return (
    <Collapsible open={open || iconMode} onOpenChange={toggle} className="group/more">
      <SidebarGroup>
        <SidebarGroupLabel asChild className={SECTION_LABEL}>
          <CollapsibleTrigger className="w-full hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
            {section.title}
            <ChevronRight className="ml-auto transition-transform group-data-[state=open]/more:rotate-90" />
          </CollapsibleTrigger>
        </SidebarGroupLabel>
        <CollapsibleContent>
          <SidebarGroupContent>
            <NavEntries items={section.items} trail={trail} />
          </SidebarGroupContent>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  );
}

/** Section labels: small uppercase with letter spacing, as in the reference portal (PT-1, T-2384). */
export const SECTION_LABEL = "text-overline tracking-wider uppercase";

export function AppSidebar({ sections, footer }: { sections: NavSection[]; footer: NavItem[] }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const user = useCurrentUser();
  const logout = useLogout();
  const shell = useAgencyShell();
  const { isMobile } = useSidebar();
  // The most specific entry the page sits under; a query child such as the line-up sheet only with its query.
  const trail = navTrail([...sections.flatMap((s) => s.items), ...footer], pathname, searchParams);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link href="/dashboard" aria-label="First Attempt HRMS home">
                <Logo brand={{ name: shell.agencyName, logoUrl: shell.logoUrl }} />
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {sections.map((section) =>
          section.collapsible ? (
            <MoreSection key={section.title} section={section} trail={trail} />
          ) : (
            <SidebarGroup key={section.title}>
              <SidebarGroupLabel className={SECTION_LABEL}>{section.title}</SidebarGroupLabel>
              <SidebarGroupContent>
                <NavEntries items={section.items} trail={trail} />
              </SidebarGroupContent>
            </SidebarGroup>
          ),
        )}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          {footer.map((item) => (
            <NavLink key={item.slug} item={item} active={trail.length === 1 && trail[0]?.slug === item.slug} />
          ))}
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
                  <Avatar className="size-8 rounded-lg">
                    <AvatarFallback className="rounded-lg bg-primary-soft text-primary">{user.name.charAt(0).toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <div className="grid flex-1 text-left leading-tight">
                    <span className="truncate text-sm font-medium">{user.name}</span>
                    <span className="truncate text-xs opacity-70">{ROLE_LABEL[user.role]}</span>
                  </div>
                  <ChevronsUpDown className="ml-auto size-4" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side={isMobile ? "top" : "right"} align="end" className="w-56">
                <DropdownMenuLabel className="grid font-normal">
                  <span className="truncate font-medium">{user.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{user.email}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/settings"><UserRound /> Profile & settings</Link>
                </DropdownMenuItem>
                <DropdownMenuItem disabled={logout.isPending} onSelect={() => logout.mutate()}>
                  <LogOut /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
