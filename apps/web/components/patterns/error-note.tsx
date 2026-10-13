import { cn } from "@/lib/utils";

const TONE = {
  danger: { box: "bg-danger-soft", text: "text-danger" },
  warning: { box: "bg-warning-soft", text: "text-warning" },
} as const;

/**
 * The one inline error block (T-049): an `alert` the screen reader announces. `box` (default) is a
 * tinted block for a form or a list; `plain` is bare coloured text for a small sub-list. `xs` for
 * a sheet's side notes. `warning` is for a blocker that is not a failed request. `className` only
 * adds layout (a margin, padding).
 */
export function ErrorNote({
  id,
  variant = "box",
  size = "sm",
  tone = "danger",
  className,
  children,
}: {
  id?: string;
  variant?: "box" | "plain";
  size?: "sm" | "xs";
  tone?: keyof typeof TONE;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <p
      id={id}
      role="alert"
      className={cn(size === "sm" ? "text-sm" : "text-xs", TONE[tone].text, variant === "box" && ["rounded-md px-3 py-2", TONE[tone].box], className)}
    >
      {children}
    </p>
  );
}
