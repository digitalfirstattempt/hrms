import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

/** The filter a link from another page put on a list, with a button to take it off (T-2507). */
export function ShowingChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">Showing</span>
      <span className="font-medium">{label}</span>
      <Button variant="outline" size="sm" onClick={onClear}>
        <X /> Clear<span className="sr-only"> {label} filter</span>
      </Button>
    </div>
  );
}
