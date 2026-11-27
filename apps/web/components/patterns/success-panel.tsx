"use client";

import { CircleCheck, Copy, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { StatusBadge, type Tone } from "./status-badge";

/** Copies `text` and says so; a browser without clipboard access gets a hint to copy it by hand. */
export async function copyReference(text: string, clipboard: Pick<Clipboard, "writeText"> | undefined): Promise<boolean> {
  try {
    if (!clipboard) throw new Error("No clipboard");
    await clipboard.writeText(text);
    toast.success("Reference ID copied.");
    return true;
  } catch {
    toast.message(`Copy the reference ID by hand: ${text}`);
    return false;
  }
}

/**
 * What a submit that starts a review shows (T-2386, D-22386, spec PT-9): an icon, a title, one line; an info strip with
 * the reference ID and a copy button, the date and the status pill; "What happens next?" as numbered steps with a
 * status pill and a time hint; a help strip; and one primary action.
 */
export function SuccessPanel({
  icon: Icon = CircleCheck,
  title,
  line,
  reference,
  date,
  status,
  steps,
  help,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  line: string;
  reference: string;
  /** Already formatted (`formatDateTime`). */
  date: string;
  status: { label: string; tone: Tone };
  steps: readonly { title: string; status: { label: string; tone: Tone }; time?: string }[];
  help?: readonly string[];
  action: { label: string; href: string };
}) {
  return (
    <section aria-label={title} className="mx-auto grid w-full max-w-2xl grid-cols-[minmax(0,1fr)] gap-6 rounded-xl border bg-card p-4 text-center sm:p-8">
      <div className="grid justify-items-center gap-2">
        <span className="flex size-14 items-center justify-center rounded-full bg-success-soft text-success">
          <Icon className="size-7" aria-hidden />
        </span>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <p className="max-w-md text-sm text-muted-foreground">{line}</p>
      </div>
      <dl className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border bg-muted/40 p-3 text-left text-sm sm:grid-cols-3">
        <div className="grid gap-0.5">
          <dt className="text-xs text-muted-foreground">Reference ID</dt>
          <dd className="flex items-center gap-1">
            <span className="font-mono">{reference}</span>
            <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Copy reference ID" onClick={() => void copyReference(reference, globalThis.navigator?.clipboard)}>
              <Copy aria-hidden />
            </Button>
          </dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-xs text-muted-foreground">Submitted</dt>
          <dd className="tabular">{date}</dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-xs text-muted-foreground">Status</dt>
          <dd>
            <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
          </dd>
        </div>
      </dl>
      {steps.length > 0 && (
        <div className="grid gap-3 text-left">
          <h2 className="text-sm font-semibold">What happens next?</h2>
          <ol className="grid gap-2">
            {steps.map((step, index) => (
              <li key={step.title} className="flex items-start gap-3 rounded-lg border p-3 text-sm">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-medium text-primary tabular">{index + 1}</span>
                <div className="grid min-w-0 flex-1 gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{step.title}</span>
                    <StatusBadge tone={step.status.tone}>{step.status.label}</StatusBadge>
                  </div>
                  {step.time && <span className="text-xs text-muted-foreground">{step.time}</span>}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
      {help && help.length > 0 && (
        <ul className="grid gap-1 rounded-lg bg-info-soft p-3 text-left text-sm text-info sm:grid-cols-3">
          {help.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      <div className="flex justify-center">
        <Button asChild>
          <Link href={action.href}>{action.label}</Link>
        </Button>
      </div>
    </section>
  );
}
