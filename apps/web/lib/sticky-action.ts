/**
 * The row action column of a wide table stays in view while the table scrolls sideways (T-052): in a
 * narrow content area the data columns would push the actions off the right edge. The sticky cell needs a
 * solid background, so it repeats the row's hover (`muted` at 50% over `card`) and selected colours; the
 * row carries `group`. Used by the lead bank and the Payments Outstanding tab.
 */
export const STICKY_ACTION =
  "sticky right-0 bg-card group-hover:bg-[color-mix(in_oklch,var(--muted)_50%,var(--card))] group-data-[state=selected]:bg-muted";
