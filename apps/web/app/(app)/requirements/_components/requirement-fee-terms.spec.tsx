// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RequirementFeeTerms } from "./requirement-fee-terms";
import type { Requirement } from "./queries";

vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/api/errors", () => ({ errorMessage: () => "error" }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "MANAGER" }) }));
vi.mock("./queries", () => ({ useDecideCommercial: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }) }));

beforeEach(installDomPolyfills);
afterEach(cleanup);

type Client = Partial<Requirement["client"]>;

function show(client: Client, fee = true) {
  const requirement = {
    id: "r1",
    title: "Telecaller for Deepa Foods",
    ...(fee ? { commercialStatus: "APPROVED", feeSlabs: [], feeCtcBasis: null, paymentTermsDays: null } : {}),
    client: { id: "c1", code: 1, name: "Deepa Foods", ...client },
  } as unknown as Requirement;
  return render(<RequirementFeeTerms requirement={requirement} archived={false} />);
}

describe("RequirementFeeTerms sourcing fee", () => {
  it.each([
    ["ANNUAL_CTC", "8.33% of annual CTC"],
    ["MONTHLY_CTC", "8.33% of monthly CTC"],
    ["TAKE_HOME", "8.33% of monthly take-home"],
  ] as const)("names the %s basis of a percent sourcing fee", (basis, text) => {
    show({ sourcingFeeBasisPoints: 833, sourcingFeePaise: null, sourcingFeeCtcBasis: basis, feeCtcBasis: null });
    expect(screen.getByText(text)).toBeTruthy();
  });

  it("falls back to the client's fee basis when the sourcing basis is null", () => {
    show({ sourcingFeeBasisPoints: 500, sourcingFeePaise: null, sourcingFeeCtcBasis: null, feeCtcBasis: "TAKE_HOME" });
    expect(screen.getByText("5% of monthly take-home (the fee basis)")).toBeTruthy();
  });

  it("shows a flat sourcing fee as money", () => {
    show({ sourcingFeePaise: 1_500_000, sourcingFeeBasisPoints: null, sourcingFeeCtcBasis: null, feeCtcBasis: null });
    expect(screen.getByText(/15,000/)).toBeTruthy();
    expect(screen.queryByText(/% of/)).toBeNull();
  });

  it("shows a dash when the client has no sourcing fee", () => {
    show({ sourcingFeePaise: null, sourcingFeeBasisPoints: null, sourcingFeeCtcBasis: null, feeCtcBasis: null });
    expect(screen.getByText("Sourcing fee").nextElementSibling?.textContent).toBe("—");
  });

  it("draws nothing for a role that cannot see fees", () => {
    show({}, false);
    expect(screen.queryByText("Sourcing fee")).toBeNull();
  });
});

describe("RequirementFeeTerms fee basis (T-2437, CH-25)", () => {
  it.each([
    ["MONTHLY_CTC", "Same as client (monthly CTC)"],
    ["TAKE_HOME", "Same as client (monthly take-home)"],
    [null, "Same as client"],
  ] as const)("a job that follows its client (client basis %s) reads '%s'", (basis, text) => {
    show({ feeCtcBasis: basis });
    expect(screen.getByText("Fee basis").nextElementSibling?.textContent).toBe(text);
  });
});
