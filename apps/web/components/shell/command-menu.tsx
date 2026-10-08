"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { NavSection } from "@fa/shared";
import { Search } from "lucide-react";
import { NAV_ICONS } from "@/components/nav-icons";
import { Button } from "@/components/ui/button";
import {
  Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";

export function CommandMenu({ sections }: { sections: NavSection[] }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <Button
        variant="outline"
        aria-label="Search"
        className="size-9 justify-center gap-2 px-0 font-normal text-muted-foreground sm:w-full sm:max-w-xs sm:justify-start sm:px-3"
        onClick={() => setOpen(true)}
      >
        <Search className="size-4" />
        <span className="hidden sm:inline">Search or jump to…</span>
        <kbd className="ml-auto hidden rounded border bg-muted px-1.5 font-mono text-[11px] sm:inline">⌘K</kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Jump to" description="Search modules">
        <Command>
          <CommandInput placeholder="Search modules…" />
          <CommandList>
            <CommandEmpty>No module found.</CommandEmpty>
            {sections.filter((s) => s.items.length > 0).map((section) => (
              <CommandGroup key={section.title} heading={section.title}>
                {section.items.map((item) => {
                  const Icon = NAV_ICONS[item.icon];
                  return (
                    <CommandItem
                      key={item.slug}
                      value={item.title}
                      onSelect={() => {
                        setOpen(false);
                        router.push(`/${item.slug}`);
                      }}
                    >
                      <Icon />
                      {item.title}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
