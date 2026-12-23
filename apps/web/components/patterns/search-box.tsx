import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** The search field: magnifier and `Input`. `SearchBox` wraps it in a form; a filter bar with more fields in one form uses it bare. */
export function SearchInput({ name = "q", value, placeholder, label, className }: { name?: string; value: string; placeholder: string; label: string; className?: string }) {
  return (
    <div className={cn("relative sm:max-w-xs sm:min-w-44 sm:flex-1", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input key={value} name={name} defaultValue={value} placeholder={placeholder} aria-label={label} className="pl-8" />
    </div>
  );
}

/** The one search box of a list's filter bar. Enter submits; `onSearch` gets the trimmed text (empty clears the filter). */
export function SearchBox({ value, onSearch, placeholder, label, className }: { value: string; onSearch: (value: string) => void; placeholder: string; label: string; className?: string }) {
  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        onSearch(String(new FormData(event.currentTarget).get("q") ?? "").trim());
      }}
      className={cn("sm:max-w-xs sm:min-w-44 sm:flex-1", className)}
    >
      <SearchInput value={value} placeholder={placeholder} label={label} className="sm:max-w-none" />
    </form>
  );
}
