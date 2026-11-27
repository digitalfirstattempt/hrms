import type { ReactNode } from "react";
import Link from "next/link";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

/** Up to two initials for an avatar: the first letters of the first and last words ("Deepa Rao" → "DR"); "?" for no name. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0]!;
  const last = words.length > 1 ? words.at(-1)! : "";
  return (Array.from(first)[0]! + (last ? Array.from(last)[0]! : "")).toLocaleUpperCase("en-IN");
}

/**
 * The first cell of a table row (PT-6, T-2384): initials avatar, the name in bold (a link when `href` is set) and a
 * muted second line (a code, phone or client). `secondary` may be any node, e.g. a code in `font-mono`.
 */
export function EntityCell({ name, secondary, href }: { name: string; secondary?: ReactNode; href?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar className="size-8 shrink-0">
        <AvatarFallback className="bg-primary-soft text-xs font-semibold text-primary" aria-hidden="true">
          {initialsOf(name)}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        {href ? (
          <Link href={href} className="block truncate font-semibold hover:underline">
            {name}
          </Link>
        ) : (
          <span className="block truncate font-semibold">{name}</span>
        )}
        {secondary !== undefined && secondary !== null && secondary !== "" && <span className="block truncate text-xs text-muted-foreground">{secondary}</span>}
      </div>
    </div>
  );
}
