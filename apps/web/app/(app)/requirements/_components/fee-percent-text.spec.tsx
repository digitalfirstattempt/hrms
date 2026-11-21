// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FeePercentText } from "./fee-percent-text";

afterEach(cleanup);

describe("FeePercentText (T-2323)", () => {
  it.each([
    ["MONTHLY_TAKE_HOME", null, "8% of monthly take-home"],
    [null, "TAKE_HOME", "8% of monthly take-home"],
    ["ANNUAL_CTC", "TAKE_HOME", "8% of annual CTC"],
    ["MONTHLY_CTC", null, "8% of monthly CTC"],
    [null, null, "8% of annual CTC"],
  ] as const)("override %s, client %s reads %s", (override, client, text) => {
    render(<FeePercentText feePercentBp={800} feeCtcBasis={override} clientFeeCtcBasis={client} />);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText("8% of CTC")).toBeNull();
  });
});
