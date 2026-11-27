import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";

/** "← Back to <list>" at the top right of a detail page (PT-11) or a create wizard (PT-7), T-2385, D-22385. */
export function BackLink({ href, list }: { href: string; list: string }) {
  return (
    <Button asChild variant="outline">
      <Link href={href}>
        <ArrowLeft aria-hidden="true" />
        Back to {list}
      </Link>
    </Button>
  );
}
