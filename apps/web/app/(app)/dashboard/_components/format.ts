import { formatPaise } from "@/lib/money";
import type { DashboardTile } from "./queries";

const COUNT = new Intl.NumberFormat("en-IN");

/** What a tile shows: rupees for paise, "7 / 12" for a part of a total, else an Indian-grouped count. */
export function tileValue(tile: Pick<DashboardTile, "value" | "unit" | "of">): string {
  if (tile.unit === "PAISE") return formatPaise(tile.value);
  if (tile.of !== undefined) return `${COUNT.format(tile.value)} / ${COUNT.format(tile.of)}`;
  return COUNT.format(tile.value);
}
