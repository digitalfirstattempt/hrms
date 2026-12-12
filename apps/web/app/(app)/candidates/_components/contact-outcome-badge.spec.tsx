// @vitest-environment jsdom
import { CONTACT_OUTCOMES, CONTACT_OUTCOME_LABEL } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONTACT_OUTCOME_TONE, ContactOutcomeBadge } from "./contact-outcome-badge";

vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
afterEach(cleanup);

describe("ContactOutcomeBadge (T-2458)", () => {
  it("has a tone for every outcome", () => {
    expect(Object.keys(CONTACT_OUTCOME_TONE).sort()).toEqual([...CONTACT_OUTCOMES].sort());
  });

  it.each(CONTACT_OUTCOMES)("labels %s from the shared list", (outcome) => {
    render(<ContactOutcomeBadge outcome={outcome} />);
    expect(screen.getByText(CONTACT_OUTCOME_LABEL[outcome])).toBeTruthy();
  });

  it("marks Interested as good news and Do not contact as a stop", () => {
    expect(CONTACT_OUTCOME_TONE.INTERESTED).toBe("success");
    expect(CONTACT_OUTCOME_TONE.DO_NOT_CONTACT).toBe("danger");
    render(<ContactOutcomeBadge outcome="DO_NOT_CONTACT" />);
    expect(screen.getByText("Do not contact").className).toContain("text-danger");
  });
});
