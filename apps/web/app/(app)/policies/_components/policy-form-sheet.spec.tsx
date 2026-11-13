// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PolicyFormSheet } from "./policy-form-sheet";
import type { Policy } from "./queries";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null; isError: boolean; reset: ReturnType<typeof vi.fn> };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null, isError: false, reset: vi.fn() });
const q = vi.hoisted(() => ({ usePublishPolicy: vi.fn(), useRevisePolicy: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let publish: Mutation;
let revise: Mutation;
const onOpenChange = vi.fn();
const policy = { id: "p1", title: "Leave policy", body: "Twelve days.", version: 2 } as unknown as Policy;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  publish = mut();
  revise = mut();
  q.usePublishPolicy.mockReturnValue(publish);
  q.useRevisePolicy.mockReturnValue(revise);
});
afterEach(cleanup);

describe("PolicyFormSheet publish", () => {
  it("renders nothing while closed", () => {
    render(<PolicyFormSheet open={false} policy={null} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("publishes a new policy with title and text", async () => {
    const user = userEvent.setup();
    render(<PolicyFormSheet open policy={null} onOpenChange={onOpenChange} />);
    expect(screen.getByText("Everyone in the company is asked to read it and confirm.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Title/), "Dress code");
    await user.type(screen.getByLabelText(/^Policy/), "Smart casual.");
    await user.click(screen.getByRole("button", { name: "Publish policy" }));
    expect(publish.mutate.mock.calls[0][0]).toEqual({ title: "Dress code", body: "Smart casual." });
    publish.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Policy published.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(revise.mutate).not.toHaveBeenCalled();
  });

  it("does not send an empty form", async () => {
    const user = userEvent.setup();
    render(<PolicyFormSheet open policy={null} onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Publish policy" }));
    expect(publish.mutate).not.toHaveBeenCalled();
  });

  it("closes on Cancel", async () => {
    const user = userEvent.setup();
    render(<PolicyFormSheet open policy={null} onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API's sentence and disables the button while saving", () => {
    publish.isPending = true;
    publish.isError = true;
    publish.error = new ApiError(400, ["Title is too long."]);
    render(<PolicyFormSheet open policy={null} onOpenChange={onOpenChange} />);
    expect(screen.getByText("Title is too long.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("PolicyFormSheet revise", () => {
  it("starts from the current text and publishes the next version with the edited one", async () => {
    const user = userEvent.setup();
    render(<PolicyFormSheet open policy={policy} onOpenChange={onOpenChange} />);
    expect(screen.getByText("Revise Leave policy")).toBeTruthy();
    expect(screen.getByText("Saving publishes version 3. Everyone has to read it and confirm again.")).toBeTruthy();
    expect((screen.getByLabelText(/^Title/) as HTMLInputElement).value).toBe("Leave policy");
    await user.clear(screen.getByLabelText(/^Policy/));
    await user.type(screen.getByLabelText(/^Policy/), "Fifteen days.");
    await user.click(screen.getByRole("button", { name: "Publish version 3" }));
    expect(revise.mutate.mock.calls[0][0]).toEqual({ title: "Leave policy", body: "Fifteen days.", version: 2 });
    revise.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Version 3 published.");
    expect(publish.mutate).not.toHaveBeenCalled();
  });
});
