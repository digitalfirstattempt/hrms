"use client";

import { ChevronDown, Download, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type ExportMenuItem = { label: string; onSelect: () => void; icon?: LucideIcon; disabled?: boolean };

/**
 * The page header's export slot (PT-3, T-2384): one outline "Export" button opening the items the page passes ("Excel",
 * "PDF"). The page owns what each item does (usually `saveBlob` of an API download). No items, no button.
 */
export function ExportMenu({ items, label = "Export", disabled }: { items: ExportMenuItem[]; label?: string; disabled?: boolean }) {
  if (items.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          <Download aria-hidden="true" />
          {label}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-40">
        {items.map(({ label: text, onSelect, icon: Icon, disabled: off }) => (
          <DropdownMenuItem key={text} disabled={off} onSelect={onSelect}>
            {Icon && <Icon aria-hidden="true" />}
            {text}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
