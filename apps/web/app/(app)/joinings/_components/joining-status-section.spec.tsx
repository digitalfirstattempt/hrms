// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "TL" }) }));
vi.mock("@/app/(app)/settings/_components/rejection-reason-queries", () => ({ useRejectionReasons: () => ({ data: { items: [] } }) }));
const idle = { mutate: vi.fn(), isPending: false, isError: false, error: null };
vi.mock("./queries", () => ({ useMoveJoining: () => idle, useMoveJoiningStage: () => idle, useOpenReplacementCase: () => idle }));

import { JoiningStatusSection } from "./joining-status";
import type { Joining } from "./queries";

const dropped = (decidesOutcome: boolean) =>
  ({
    id: "j1",
    status: "DROPPED",
    joiningDate: "2026-11-01",
    activeSince: null,
    droppedOn: "2026-12-01",
    dropReason: null,
    droppedAfterJoining: false,
    decidesOutcome,
    confirmsJoined: false,
    decidesStage: decidesOutcome,
    submission: { id: "s1", candidate: { name: "Deepa" } },
  }) as unknown as Joining;

describe("JoiningStatusSection on a drop after joining (T-2541, D-22541)", () => {
  beforeEach(installDomPolyfills);
  afterEach(cleanup);

  it("points a Team Lead who does not decide the joining to the request, with no form", () => {
    render(<JoiningStatusSection joining={dropped(false)} onDone={vi.fn()} />);
    expect(screen.getByText(/moves someone who dropped back to Joined\. Use Move stage in the pipeline to ask them\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Update status" })).toBeNull();
  });

  it("offers Joined to someone who decides it, with no hint", () => {
    render(<JoiningStatusSection joining={dropped(true)} onDone={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: /Change status to/ }).textContent).toBe("Joined confirmed");
    expect(screen.queryByText(/Use Move stage in the pipeline/)).toBeNull();
  });
});
