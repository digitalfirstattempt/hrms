// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatPaise } from "@/lib/money";
vi.mock("@/lib/api/client", () => ({ api: {} }));
import { VendorLiabilityBadge } from "./vendor-liability-badge";

afterEach(cleanup);

describe("VendorLiabilityBadge", () => {
  it("prints the amount and the state", () => {
    render(<VendorLiabilityBadge liability={{ status: "PROPOSED", amountPaise: 500000, clawbackOpenPaise: 0 }} />);
    expect(screen.getByText((text) => text.startsWith(`Liability ${formatPaise(500000)}: `))).toBeTruthy();
  });

  it("notes an open claw-back to recover from the vendor", () => {
    render(<VendorLiabilityBadge liability={{ status: "APPROVED", amountPaise: 500000, clawbackOpenPaise: 120000 }} />);
    expect(screen.getByText(`${formatPaise(120000)} to recover from the vendor`)).toBeTruthy();
  });

  it("leaves the claw-back line out when nothing is open", () => {
    render(<VendorLiabilityBadge liability={{ status: "REJECTED", amountPaise: 500000, clawbackOpenPaise: 0 }} />);
    expect(screen.queryByText(/to recover/)).toBeNull();
  });
});
