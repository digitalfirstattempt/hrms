// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DeploymentExitForm } from "./deployment-exit-form";
import type { Deployment } from "./queries";

const q = vi.hoisted(() => ({ useExitDeployment: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
let exit: Mutation;
const onDone = vi.fn();

const deployment = { id: "dep-1", startsOn: "2026-01-01", client: { id: "c1", name: "Deepa Textiles", code: 7 }, employee: { id: "e1", name: "Deepa" } } as unknown as Deployment;
const show = () => render(<DeploymentExitForm deployment={deployment} onDone={onDone} />);
const setDate = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  // 19:00 UTC on 15 Jun is already 16 Jun in India.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-15T19:00:00Z"));
  exit = { mutate: vi.fn(), isPending: false, error: null };
  q.useExitDeployment.mockReturnValue(exit);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("DeploymentExitForm", () => {
  it("starts the last working day on today in India and limits the dates", () => {
    show();
    expect(screen.getByText("Exit from Deepa Textiles")).toBeTruthy();
    const last = screen.getByLabelText(/Last working day/) as HTMLInputElement;
    expect(last.value).toBe("2026-06-16");
    expect(last.min).toBe("2026-01-01");
    expect(last.max).toBe("2026-06-16");
    expect((screen.getByLabelText("Notice given on") as HTMLInputElement).max).toBe("2026-06-16");
  });

  it("records an exit without a notice date and leaves the key out", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    show();
    await user.type(screen.getByLabelText(/Reason/), "Resigned");
    await user.click(screen.getByRole("button", { name: "Record exit" }));
    const [args, opts] = exit.mutate.mock.calls[0];
    expect(args).toEqual({ id: "dep-1", body: { lastWorkingDay: "2026-06-16", reason: "Resigned" } });
    act(() => opts.onSuccess({ settlementNote: null, underCommitmentBy: null }));
    expect(toast.success).toHaveBeenCalledWith("Deepa exited Deepa Textiles.");
    expect(toast.warning).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalled();
  });

  it("sends the notice date and shows the settlement note and the commitment warning", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    show();
    setDate(/^Last working day/, "2026-06-10");
    setDate("Notice given on", "2026-05-01");
    await user.type(screen.getByLabelText(/Reason/), "Contract over");
    await user.click(screen.getByRole("button", { name: "Record exit" }));
    const [args, opts] = exit.mutate.mock.calls[0];
    expect(args.body).toEqual({ lastWorkingDay: "2026-06-10", noticeGivenOn: "2026-05-01", reason: "Contract over" });
    act(() => opts.onSuccess({ settlementNote: "Settlement drafted.", underCommitmentBy: 2 }));
    expect(toast.success).toHaveBeenCalledWith("Deepa exited Deepa Textiles. Settlement drafted.");
    expect(toast.warning).toHaveBeenCalledWith("The contract is now 2 under its committed headcount.");
  });

  it("caps the notice date at the last working day", () => {
    show();
    setDate(/^Last working day/, "2026-06-10");
    expect((screen.getByLabelText("Notice given on") as HTMLInputElement).max).toBe("2026-06-10");
  });

  it("shows the API's refusal in the form", () => {
    exit.error = new ApiError(409, ["This deployment has already ended."]);
    show();
    expect(screen.getByText("This deployment has already ended.")).toBeTruthy();
  });

  it("shows the API's sentence by the reason field on a 400", () => {
    exit.error = new ApiError(400, ["Give a reason."], undefined, { reason: ["Give a reason."] });
    show();
    expect(screen.getByText("Give a reason.")).toBeTruthy();
  });

  it("disables Record exit while saving, and Cancel closes", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    exit.isPending = true;
    show();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDone).toHaveBeenCalled();
  });
});
