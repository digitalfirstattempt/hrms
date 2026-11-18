import type { SiteRate } from '@fa/shared';

/** A rate a site had before its current one (T-2111, D-2381): from `fromMonth` (`YYYY-MM-01`; null = from the start). */
export interface EarlierSiteRate extends SiteRate {
  fromMonth: string | null;
}

/**
 * The site's own rate for the month starting `monthFirst` (`YYYY-MM-01`), or null for the contract price (T-2111,
 * D-2381): the current rate from its `rateFrom` (null = every month), else the latest earlier rate begun by then, else
 * none. A stretch with no amount and no percentage is the contract price too.
 */
export function siteRateInMonth(
  current: SiteRate & { rateFrom: string | null },
  earlier: readonly EarlierSiteRate[],
  monthFirst: string,
): SiteRate | null {
  let rate: SiteRate | null = null;
  if (current.rateFrom === null || monthFirst >= current.rateFrom) {
    rate = current;
  } else {
    const ordered = [...earlier].sort((a, b) =>
      (a.fromMonth ?? '') < (b.fromMonth ?? '') ? -1 : 1,
    );
    for (const e of ordered) {
      if (e.fromMonth === null || e.fromMonth <= monthFirst) rate = e;
    }
  }
  if (!rate || (rate.ratePaise === null && rate.rateBasisPoints === null)) {
    return null;
  }
  return { ratePaise: rate.ratePaise, rateBasisPoints: rate.rateBasisPoints };
}
