const INR = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  trailingZeroDisplay: 'stripIfInteger',
});

/** Integer paise as rupees for a sentence: 9204000 → "₹92,040", 3500050 → "₹35,000.50". */
export function formatRupees(paise: number): string {
  return INR.format(paise / 100);
}
