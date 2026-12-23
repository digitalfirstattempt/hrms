// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LineupRemarkDialog, type LineupRemarkTarget } from "./lineup-remark-dialog";

type Save = (input: unknown, options: { onSuccess: () => void }) => void;
const mocks = vi.hoisted(() => ({ manager: vi.fn(), reference: vi.fn() }));
vi.mock("@/lib/lineup-remarks", () => ({
  useSetManagerRemark: () => ({ mutate: mocks.manager as Save, isPending: false, error: null }),
  useSetReferenceRemark: () => ({ mutate: mocks.reference as Save, isPending: false, error: null }),
}));

const target = (over: Partial<LineupRemarkTarget> = {}): LineupRemarkTarget => ({ kind: "manager", submissionId: "sub-1", candidateName: "Deepa", remark: "On time", ...over });
const save = () => screen.getByRole("button", { name: "Save remark" }) as HTMLButtonElement;

beforeEach(installDomPolyfills);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("LineupRemarkDialog (T-2515)", () => {
  it("is closed with no target", () => {
    render(<LineupRemarkDialog target={null} onClose={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("clears the manager remark with an empty text and closes once saved", async () => {
    mocks.manager.mockImplementation(((_input, { onSuccess }) => onSuccess()) as Save);
    const onClose = vi.fn();
    render(<LineupRemarkDialog target={target()} onClose={onClose} />);
    expect(save().disabled).toBe(true);
    await userEvent.clear(screen.getByRole("textbox", { name: "Remark" }));
    await userEvent.click(save());
    expect(mocks.manager).toHaveBeenCalledWith({ id: "sub-1", body: { remark: null } }, expect.anything());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("writes the reference remark through its own route", async () => {
    render(<LineupRemarkDialog target={target({ kind: "reference", remark: null })} onClose={vi.fn()} />);
    await userEvent.type(screen.getByRole("textbox", { name: "Remark" }), "Known");
    await userEvent.click(save());
    expect(mocks.reference).toHaveBeenCalledWith({ id: "sub-1", body: { remark: "Known" } }, expect.anything());
    expect(mocks.manager).not.toHaveBeenCalled();
  });
});
