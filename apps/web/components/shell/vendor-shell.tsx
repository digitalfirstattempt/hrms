"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronsUpDown, KeyRound, LogOut } from "lucide-react";
import { useState } from "react";
import { ChangeVendorPasswordDialog } from "@/components/shell/change-vendor-password-dialog";
import { Logo } from "@/components/shell/logo";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuButton,
  SidebarMenuItem, SidebarProvider, SidebarRail, SidebarTrigger, useSidebar,
} from "@/components/ui/sidebar";
import { useCurrentVendor, useVendorLogout } from "@/lib/vendor-session";
import { vendorPortalLinkFor, vendorPortalLinks, type VendorPortalLink } from "@/lib/vendor-portal-links";

/**
 * The vendor portal's frame (T-701, T-2372, D-22372): its own sidebar of portal pages (`VENDOR_PORTAL_LINKS`, a recruiter
 * seat gets only its four), a top bar with the page name and the theme toggle, and the account menu. No staff module
 * links, no ⌘K, no notification bell: a vendor sees nothing of the staff app.
 */
export function VendorShell({ defaultOpen, children }: { defaultOpen: boolean; children: React.ReactNode }) {
  const vendor = useCurrentVendor();
  const pathname = usePathname();
  const links = vendorPortalLinks(vendor.isMain);
  const current = vendorPortalLinkFor(pathname);
  return (
    <SidebarProvider defaultOpen={defaultOpen}>
      <Sidebar collapsible="icon">
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton size="lg" asChild>
                <Link href="/vendor" aria-label="Vendor portal home">
                  <Logo withName={false} />
                  <span className="grid min-w-0 leading-tight">
                    <span className="truncate text-sm font-semibold">{vendor.agencyName}</span>
                    <span className="truncate text-xs opacity-70">Vendor portal</span>
                  </span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {links.map((link) => (
                  <PortalLink key={link.href} link={link} active={current?.href === link.href} />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter>
          <AccountMenu />
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>
      <SidebarInset>
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-3 border-b bg-card/95 px-4 backdrop-blur print:hidden">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="h-5! self-center!" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{current?.title ?? "Vendor portal"}</span>
          <ThemeToggle />
        </header>
        <div className="mx-auto w-full max-w-6xl flex-1 p-4 md:p-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}

function PortalLink({ link, active }: { link: VendorPortalLink; active: boolean }) {
  const { setOpenMobile } = useSidebar();
  const Icon = link.icon;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip={link.title} className="data-active:bg-sidebar-primary data-active:text-sidebar-primary-foreground">
        <Link href={link.href} onClick={() => setOpenMobile(false)}>
          <Icon />
          <span>{link.title}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function AccountMenu() {
  const vendor = useCurrentVendor();
  const logout = useVendorLogout();
  const { isMobile } = useSidebar();
  const [changingPassword, setChangingPassword] = useState(false);
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
              <Avatar className="size-8 rounded-lg">
                <AvatarFallback className="rounded-lg bg-primary-soft text-primary">{vendor.name.charAt(0).toUpperCase()}</AvatarFallback>
              </Avatar>
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate text-sm font-medium">{vendor.name}</span>
                <span className="truncate text-xs opacity-70">{vendor.contactName}</span>
              </div>
              <ChevronsUpDown className="ml-auto size-4" aria-hidden />
              <span className="sr-only">Account menu</span>
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side={isMobile ? "top" : "right"} align="end" className="w-56">
            <DropdownMenuLabel className="grid font-normal">
              <span className="text-xs text-muted-foreground">Signed in as</span>
              <span className="truncate font-medium">{vendor.name}</span>
              <span className="truncate text-xs text-muted-foreground">{vendor.email}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setChangingPassword(true)}>
              <KeyRound /> Change password
            </DropdownMenuItem>
            <DropdownMenuItem disabled={logout.isPending} onSelect={() => logout.mutate()}>
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ChangeVendorPasswordDialog open={changingPassword} onOpenChange={setChangingPassword} />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
