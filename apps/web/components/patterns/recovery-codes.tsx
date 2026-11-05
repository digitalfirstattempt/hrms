"use client";

import { Copy } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/**
 * The one-time recovery codes of two-step verification (T-866, D-328), shown once. The person has to tick that they
 * saved them before `onDone` runs, because the API keeps only hashes and cannot show them again.
 */
export function RecoveryCodes({ codes, doneLabel, onDone }: { codes: readonly string[]; doneLabel: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const checkId = useId();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      toast.success("Recovery codes copied.");
    } catch {
      toast.error("Could not copy. Select the codes and copy them by hand.");
    }
  };

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        Keep these recovery codes somewhere safe. Each one works once if you lose your phone. They are shown only now.
      </p>
      <ul aria-label="Recovery codes" className="grid grid-cols-2 gap-2 rounded-lg border bg-muted p-3 font-mono text-sm">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div>
        <Button type="button" variant="outline" size="sm" onClick={copy}>
          <Copy aria-hidden /> Copy codes
        </Button>
      </div>
      <label htmlFor={checkId} className="flex items-center gap-2 text-sm">
        <input id={checkId} type="checkbox" className="size-4 accent-primary" checked={saved} onChange={(event) => setSaved(event.target.checked)} />I have saved these codes
      </label>
      <Button type="button" disabled={!saved} onClick={onDone}>
        {doneLabel}
      </Button>
    </div>
  );
}
