import { describe, expect, it } from "vitest";
import { MONEY_TOTAL_CAPPED, joiningTotalsText } from "./joinings-totals";

describe("joiningTotalsText (T-2484)", () => {
  it("shows nothing when the API sent no totals (a TL or Recruiter)", () => {
    expect(joiningTotalsText({})).toBeNull();
  });

  it("shows the capped sentence, never a partial sum", () => {
    expect(joiningTotalsText({ moneyTotalCapped: true })).toEqual({ capped: MONEY_TOTAL_CAPPED });
  });

  it("shows the three totals as rupees, each apart", () => {
    expect(
      joiningTotalsText({ clientFeeTotalPaise: 12_500_000, vendorPayoutTotalPaise: 3_000_000, recruiterPayoutTotalPaise: 150_000, moneyTotalCapped: false }),
    ).toEqual({
      items: [
        { label: "Client fee (billable only)", value: "₹1,25,000" },
        { label: "Vendor payout", value: "₹30,000" },
        { label: "Recruiter payout (raised only)", value: "₹1,500" },
      ],
    });
  });

  it("shows ₹0 for a filter with no billable joining", () => {
    const res = joiningTotalsText({ clientFeeTotalPaise: 0, vendorPayoutTotalPaise: 0, recruiterPayoutTotalPaise: 0, moneyTotalCapped: false });
    expect(res).toEqual({
      items: [
        { label: "Client fee (billable only)", value: "₹0" },
        { label: "Vendor payout", value: "₹0" },
        { label: "Recruiter payout (raised only)", value: "₹0" },
      ],
    });
  });

  it("rounds paise the way the money formatter does", () => {
    const res = joiningTotalsText({ clientFeeTotalPaise: 150, vendorPayoutTotalPaise: 0, recruiterPayoutTotalPaise: 0, moneyTotalCapped: false });
    expect(res && "items" in res ? res.items[0]?.value : null).toMatch(/^₹1/);
  });
});
