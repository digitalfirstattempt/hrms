"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ROLE_LABEL, navHref, navTrail, sectionOpenByDefault, type NavItem, type NavSection, type Role } from "@fa/shared";
import { ChevronRight, ChevronsUpDown, LogOut, UserRound } from "lucide-react";
import { NAV_ICONS } from "@/components/nav-icons";
import { Logo } from "@/components/shell/logo";
import { useAgencyShell } from "@/lib/agency-shell";
import { badgeLabel, badgeText, badgeTotal, useNavBadges, type NavBadges } from "@/lib/nav-badges";
import { useCurrentUser, useLogout } from "@/lib/session";
import { cn } from "@/lib/utils";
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

/** Red with the page colour as text; the hover and active variants repeat it so the base badge's accent text never lands on the red. */
const COUNT_BADGE =
  "rounded-full bg-danger text-background ring-2 ring-sidebar peer-hover/menu-button:text-background peer-data-active/menu-button:text-background";

/** The count beside an entry (Chat unread, T-812; Applications and Partner applications waiting, T-2393), in the danger red (PT-1); nothing at zero. */
function CountBadge({ slug, count }: { slug: string; count: number }) {
  if (count === 0) return null;
  return (
    <SidebarMenuBadge aria-label={badgeLabel(slug, count)} className={COUNT_BADGE}>
      {badgeText(count)}
    </SidebarMenuBadge>
  );
}

/** Where the More choice was kept before every section got a toggle (R-1); still read when the new key is not set. */
export const MORE_OPEN_KEY = "fa:sidebar:more-open";

/** Whether the user opened or closed a section, kept between visits (R-11, T-2393). */
export const sectionOpenKey = (title: string) => `fa:sidebar:section:${title}`;

/** The user's own choice for the section, or undefined when they have not made one. */
function readSectionOpen(title: string): boolean | undefined {
  try {
    const stored = window.localStorage.getItem(sectionOpenKey(title)) ?? (title === "More" ? window.localStorage.getItem(MORE_OPEN_KEY) : null);
    return stored === null ? undefined : stored === "true";
  } catch {
    return undefined;
  }
}

function writeSectionOpen(title: string, open: boolean) {
  try {
    window.localStorage.setItem(sectionOpenKey(title), String(open));
  } catch {
    // Private mode or storage full: the choice lasts until the page reloads.
  }
}

/** Open state that follows `inside`: it opens when the page enters and closes when it leaves; the user may toggle it in between. */
function useOpenWhenInside(inside: boolean) {
  const [open, setOpen] = useState(inside);
  const [wasInside, setWasInside] = useState(inside);
  if (inside !== wasInside) {
    setWasInside(inside);
    setOpen(inside);
  }
  return [open, setOpen] as const;
}

/** True while the desktop sidebar shows icons only: sub-menus and section labels are hidden then. */
function useIconMode() {
  const { state, isMobile } = useSidebar();
  return state === "collapsed" && !isMobile;
}

function NavLink({ item, active, badge = 0 }: { item: NavItem; active: boolean; badge?: number }) {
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
      <CountBadge slug={item.slug} count={badge} />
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
  const [open, setOpen] = useOpenWhenInside(inside);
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

function NavEntries({ items, trail, badges }: { items: NavItem[]; trail: NavItem[]; badges: NavBadges }) {
  const [top, child] = trail;
  return (
    <SidebarMenu>
      {items.map((item) =>
        item.children ? (
          <NavGroup key={item.slug} item={item} items={item.children} active={top?.slug === item.slug ? child : undefined} />
        ) : (
          <NavLink key={item.slug} item={item} active={trail.length === 1 && top?.slug === item.slug} badge={badges[item.slug]} />
        ),
      )}
    </SidebarMenu>
  );
}

/**
 * A section whose label opens and closes it (R-11, T-2393): every section except Overview. It starts as the user left
 * it, or as the role's default (`sectionOpenByDefault`), and is always open while the page is inside it. Closed, its
 * label shows the sum of its entries' counts, so an unread chat message is seen while More is closed.
 */
function CollapsibleSection({ section, trail, role, badges }: { section: NavSection; trail: NavItem[]; role: Role; badges: NavBadges }) {
  const inside = section.items.some((i) => i.slug === trail[0]?.slug);
  const iconMode = useIconMode();
  const [choice, setChoice] = useState(() => readSectionOpen(section.title) ?? sectionOpenByDefault(role, section.title));
  const open = choice || inside || iconMode;
  const toggle = (next: boolean) => {
    // The section holding the page stays open, and so do the icons in icon mode: there is no choice to keep then.
    if (inside || iconMode) return;
    setChoice(next);
    writeSectionOpen(section.title, next);
  };
  const waiting = open ? 0 : badgeTotal(section.items, badges);
  return (
    <Collapsible open={open} onOpenChange={toggle} className="group/section">
      <SidebarGroup>
        <SidebarGroupLabel asChild className={SECTION_LABEL}>
          <CollapsibleTrigger className="w-full hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
            {section.title}
            {waiting > 0 && (
              <span
                data-slot="section-badge"
                aria-label={`${waiting} new in ${section.title}`}
                className="tabular ml-auto rounded-full bg-danger px-1.5 py-px text-xs font-medium tracking-normal text-background"
              >
                {badgeText(waiting)}
              </span>
            )}
            <ChevronRight className={cn("transition-transform group-data-[state=open]/section:rotate-90", waiting > 0 ? "ml-1" : "ml-auto")} />
          </CollapsibleTrigger>
        </SidebarGroupLabel>
        <CollapsibleContent>
          <SidebarGroupContent>
            <NavEntries items={section.items} trail={trail} badges={badges} />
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
  const items = [...sections.flatMap((s) => s.items), ...footer];
  const trail = navTrail(items, pathname, searchParams);
  const badges = useNavBadges(items);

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
            <CollapsibleSection key={section.title} section={section} trail={trail} role={user.role} badges={badges} />
          ) : (
            <SidebarGroup key={section.title}>
              <SidebarGroupLabel className={SECTION_LABEL}>{section.title}</SidebarGroupLabel>
              <SidebarGroupContent>
                <NavEntries items={section.items} trail={trail} badges={badges} />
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
