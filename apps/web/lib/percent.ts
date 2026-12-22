/**
 * The one way a percentage reads on screen (T-2508, D-22508f): at most one decimal for a share that was worked out, at most
 * two for an agreed rate or a margin in basis points, no trailing zeros, and a dash when there was nothing to divide.
 */

/** A share worked out by the API ("33.3%", "50%", "0%"); a dash for none. */
export function formatPercent(value: number | null): string {
  return value === null ? "—" : `${Number(value.toFixed(1))}%`;
}

/** Basis points, such as a fee or a margin ("8.33%", "10%", "-0.05%"); a dash for none. */
export function formatRate(basisPoints: number | null): string {
  return basisPoints === null ? "—" : `${Number((basisPoints / 100).toFixed(2))}%`;
}
