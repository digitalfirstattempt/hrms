/** The periods of the vendor dashboard's charts, in India calendar months, this one included (T-2375d, D-22427). */
export const VENDOR_TREND_PERIODS = [3, 6, 12] as const;
export type VendorTrendPeriod = (typeof VENDOR_TREND_PERIODS)[number];

export const DEFAULT_VENDOR_TREND_PERIOD: VendorTrendPeriod = 6;
