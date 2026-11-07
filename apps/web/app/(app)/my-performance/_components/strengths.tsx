import { MY_PERFORMANCE_RULE, type ConversionVerdict, type Stage } from "@fa/shared";
import { Minus, TrendingDown, TrendingUp } from "lucide-react";
import type { ReactNode } from "react";
import { useStageName } from "@/lib/pipeline-config";
import { cn } from "@/lib/utils";
import type { Conversion, MyOverview } from "./queries";

const percent = (value: number | null) => (value === null ? "–" : `${value}%`);
const stepName = (c: Conversion, stageLabel: (stage: Stage) => string) => `${stageLabel(c.from)} to ${stageLabel(c.to)}`;

/**
 * Strengths and weak areas (T-782, F-068, D-118): the API sets each stage conversion of the person against the
 * team's and gives the verdict; this only lists them. The rule is printed under the lists so nobody has to guess.
 */
export function Strengths({ data }: { data: MyOverview }) {
  const stageLabel = useStageName();
  const { MARGIN_POINTS, MIN_SAMPLE, MIN_PEERS } = MY_PERFORMANCE_RULE;
  const by = (verdict: ConversionVerdict) => data.conversions.filter((c) => c.verdict === verdict);
  const strengths = by("STRENGTH");
  const weak = by("WEAK");
  const onPar = by("ON_PAR");
  const judged = strengths.length + weak.length + onPar.length;

  return (
    <div className="grid gap-4 rounded-xl border bg-card p-4">
      {data.teamSize === 0 ? (
        <p className="text-sm text-muted-foreground">
          There is no team to compare you with yet. This needs at least {MIN_PEERS} colleagues in your role who report to the same person as you.
        </p>
      ) : judged === 0 ? (
        <p className="text-sm text-muted-foreground">
          Not enough submissions yet to compare you with your team of {data.teamSize}. A step needs at least {MIN_SAMPLE} submissions at the stage before it, for you and for them.
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Group title="Strengths" icon={<TrendingUp className="size-4 text-success" />} empty="None this month." rows={strengths} tone="text-success" />
          <Group title="Weak areas" icon={<TrendingDown className="size-4 text-danger" />} empty="None this month." rows={weak} tone="text-danger" />
        </div>
      )}
      {onPar.length > 0 && (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Minus className="mt-0.5 size-4 shrink-0" />
          <span>On par with the team: {onPar.map((c) => stepName(c, stageLabel)).join(", ")}.</span>
        </p>
      )}
      <p className="border-t pt-3 text-xs text-muted-foreground">
        How this is worked out: for each step, of your submissions that reached the stage before, the share that reached the next. A step is a strength when
        that share is {MARGIN_POINTS} points or more above your team&apos;s, and a weak area when it is {MARGIN_POINTS} points or more below. The team is the
        other people in your role under your line manager, together; nobody is named.
      </p>
    </div>
  );
}

function Group({ title, icon, empty, rows, tone }: { title: string; icon: ReactNode; empty: string; rows: Conversion[]; tone: string }) {
  const stageLabel = useStageName();
  return (
    <section aria-label={title} className="grid content-start gap-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        {icon}
        {title}
      </h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="grid gap-2">
          {rows.map((c) => (
            <li key={c.from} className="grid gap-0.5 text-sm">
              <span className="font-medium">{stepName(c, stageLabel)}</span>
              <span className="tabular text-muted-foreground">
                You <span className={cn("font-semibold", tone)}>{percent(c.ownPercent)}</span> · team {percent(c.teamPercent)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
