import Image from "next/image";
import { cn } from "@/lib/utils";

/** The brand mark. With `brand` (the agency's name and logo, T-1531) it shows them; without, the First Attempt mark. */
export function Logo({
  className,
  withName = true,
  brand,
}: {
  className?: string;
  withName?: boolean;
  brand?: { name: string | null; logoUrl: string | null };
}) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      {brand?.logoUrl ? (
        <div className="relative size-8 shrink-0 overflow-hidden rounded-lg bg-white ring-1 ring-border">
          <Image src={brand.logoUrl} alt="" fill unoptimized sizes="32px" className="object-contain p-0.5" />
        </div>
      ) : (
        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-[13px] font-bold tracking-tight text-primary-foreground">
          FA
        </div>
      )}
      {withName && (
        <div className="grid leading-tight">
          <span className="truncate text-sm font-semibold">{brand?.name ?? "First Attempt"}</span>
          <span className="truncate text-xs opacity-70">HRMS</span>
        </div>
      )}
    </div>
  );
}
