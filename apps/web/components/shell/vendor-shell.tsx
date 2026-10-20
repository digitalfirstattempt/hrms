"use client";

import { ChevronsUpDown, KeyRound, LogOut } from "lucide-react";
import { useState } from "react";
import { ChangeVendorPasswordDialog } from "@/components/shell/change-vendor-password-dialog";
import { Logo } from "@/components/shell/logo";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useCurrentVendor, useVendorLogout } from "@/lib/vendor-session";

/**
 * The vendor portal's frame (T-701): a top bar and one column of content. No staff sidebar, no
 * ⌘K, no notification bell, no module links: a vendor sees nothing of the staff app.
 */
export function VendorShell({ children }: { children: React.ReactNode }) {
  const vendor = useCurrentVendor();
  const logout = useVendorLogout();
  const [changingPassword, setChangingPassword] = useState(false);
  return (
    <div className="min-h-svh bg-background">
      <header className="bg-sidebar text-sidebar-foreground">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-3 px-4 md:px-6">
          <Logo withName={false} />
          <div className="grid min-w-0 flex-1 leading-tight">
            <span className="truncate text-sm font-semibold">
              <span className="hidden sm:inline">First Attempt · </span>Vendor portal
            </span>
            <span className="hidden truncate text-xs opacity-70 sm:block">Submit candidates and follow where they are.</span>
          </div>
          <ThemeToggle />
          <DropdownMenu>
            <DropdownMenuTrigger className="flex min-w-0 items-center gap-2 rounded-lg bg-sidebar-accent px-2 py-1.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              <Avatar className="size-7 rounded-md">
                <AvatarFallback className="rounded-md bg-primary-soft text-xs text-primary">{vendor.name.charAt(0).toUpperCase()}</AvatarFallback>
              </Avatar>
              <span className="hidden min-w-0 leading-tight sm:grid">
                <span className="truncate text-xs font-medium">{vendor.name}</span>
                <span className="truncate text-xs opacity-70">{vendor.contactName}</span>
              </span>
              <ChevronsUpDown className="size-4 shrink-0 opacity-70" aria-hidden />
              <span className="sr-only">Account menu</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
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
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl p-4 md:p-6">{children}</main>
      <ChangeVendorPasswordDialog open={changingPassword} onOpenChange={setChangingPassword} />
    </div>
  );
}
