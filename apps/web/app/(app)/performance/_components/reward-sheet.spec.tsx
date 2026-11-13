// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RewardSheet } from "./reward-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useGrantReward: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("./recipient-picker", () => ({
  RecipientPicker: ({ value, onChange, error }: { value: string; onChange: (id: string) => void; error?: string | null }) => (
    <div>
      <span>chosen: {value || "nobody"}</span>
      {error && <span>picker invalid</span>}
      <button type="button" onClick={() => onChange("u7")}>
        choose Deepa
      </button>
    </div>
  ),
}));

let grant: Mutation;
const onOpenChange = vi.fn();
const show = (month = "2026-10") => render(<RewardSheet open month={month} onOpenChange={onOpenChange} />);
const give = () => fireEvent.click(screen.getByRole("button", { name: "Give reward" }));

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-12T19:00:00Z"));
  grant = { mutate: vi.fn(), isPending: false, error: null };
  q.useGrantReward.mockReturnValue(grant);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("RewardSheet", () => {
  it("renders nothing while closed", () => {
    render(<RewardSheet open={false} month="2026-10" onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks who gets the reward before sending anything", () => {
    show();
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Top recruiter" } });
    give();
    expect(screen.getAllByText("Choose who gets the reward.").length).toBeGreaterThan(0);
    expect(screen.getByText("picker invalid")).toBeTruthy();
    expect(grant.mutate).not.toHaveBeenCalled();
  });

  it("clears the missing-person message once someone is chosen", () => {
    show();
    give();
    fireEvent.click(screen.getByRole("button", { name: "choose Deepa" }));
    expect(screen.queryByText("Choose who gets the reward.")).toBeNull();
    expect(screen.getByText("chosen: u7")).toBeTruthy();
  });

  it("sends the person, the viewed month, a title and null note and gift when they are blank", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "choose Deepa" }));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Top recruiter" } });
    give();
    const [body, opts] = grant.mutate.mock.calls[0];
    expect(body).toEqual({ recipientId: "u7", month: "2026-10", title: "Top recruiter", note: null, gift: null });
    opts.onSuccess({ recipient: { name: "Deepa" } });
    expect(toast.success).toHaveBeenCalledWith("Reward given to Deepa.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("trims the note and the gift", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "choose Deepa" }));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Star" } });
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "  Closed five roles  " } });
    fireEvent.change(screen.getByLabelText("Gift"), { target: { value: " Movie voucher " } });
    give();
    expect(grant.mutate.mock.calls[0][0]).toMatchObject({ note: "Closed five roles", gift: "Movie voucher" });
  });

  it("opens on this month when the viewed month is next month", () => {
    show("2026-11");
    fireEvent.click(screen.getByRole("button", { name: "choose Deepa" }));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Star" } });
    give();
    expect(grant.mutate.mock.calls[0][0].month).toBe("2026-10");
  });

  it("lets the person pick an earlier month, including one older than a year", async () => {
    const user = userEvent.setup();
    show("2025-06");
    await user.click(screen.getByRole("combobox"));
    expect(screen.getByRole("option", { name: "June 2025" })).toBeTruthy();
    await user.click(screen.getByRole("option", { name: "September 2026" }));
    fireEvent.click(screen.getByRole("button", { name: "choose Deepa" }));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Star" } });
    give();
    expect(grant.mutate.mock.calls[0][0].month).toBe("2026-09");
  });

  it("shows the API's refusal (422) and a busy button", () => {
    grant.error = new ApiError(422, ["That person is not in your team."]);
    grant.isPending = true;
    show();
    expect(screen.getByText("That person is not in your team.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("closes on Cancel", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
