"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ROLE_LABEL, type NavItem, type NavSection } from "@fa/shared";
import { ChevronsUpDown, LogOut, UserRound } from "lucide-react";
import { NAV_ICONS } from "@/components/nav-icons";
import { Logo } from "@/components/shell/logo";
import { useChatUnread } from "@/lib/chat-unread";
import { useAgencyShell } from "@/lib/agency-shell";
import { useCurrentUser, useLogout } from "@/lib/session";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarRail, useSidebar,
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
        <Link href={`/${item.slug}`} onClick={() => setOpenMobile(false)}>
          <Icon />
          <span>{item.title}</span>
        </Link>
      </SidebarMenuButton>
      {item.slug === "chat" && <ChatBadge />}
    </SidebarMenuItem>
  );
}

export function AppSidebar({ sections, footer }: { sections: NavSection[]; footer: NavItem[] }) {
  const pathname = usePathname();
  const user = useCurrentUser();
  const logout = useLogout();
  const shell = useAgencyShell();
  const { isMobile } = useSidebar();
  const isActive = (slug: string) => pathname === `/${slug}` || pathname.startsWith(`/${slug}/`);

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
        {sections.map((section) => (
          <SidebarGroup key={section.title}>
            <SidebarGroupLabel>{section.title}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {section.items.map((item) => (
                  <NavLink key={item.slug} item={item} active={isActive(item.slug)} />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          {footer.map((item) => (
            <NavLink key={item.slug} item={item} active={isActive(item.slug)} />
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
