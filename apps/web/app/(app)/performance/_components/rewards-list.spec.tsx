// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RewardsList } from "./rewards-list";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean };
const mocks = vi.hoisted(() => ({ me: { id: "me", role: "MANAGER" }, rewards: vi.fn() }));
const q = vi.hoisted(() => ({ useRewards: vi.fn(), useWithdrawReward: vi.fn(), useClaimReward: vi.fn(), useHandOverReward: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => mocks.me }));
vi.mock("./queries", () => q);

let withdraw: Mutation;
let claim: Mutation;
let handOver: Mutation;
const onPage = vi.fn();

const reward = (over: Record<string, unknown> = {}) => ({
  id: "w1",
  title: "Top recruiter",
  month: "2026-10",
  note: "Closed five roles",
  gift: null,
  status: "GIVEN",
  createdAt: "2026-10-12T19:00:00.000Z",
  claimedAt: null,
  handedOverAt: null,
  recipient: { id: "r1", name: "Deepa", role: "RECRUITER" },
  grantedBy: { id: "me", name: "Meera" },
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, page: 1, pageSize: 25, total: items.length, ...over });
const result = (data: unknown, over: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...over });
const show = (showRecipient = true) => render(<RewardsList month="2026-10" page={1} onPage={onPage} showRecipient={showRecipient} emptyHint="Nothing yet." />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.me = { id: "me", role: "MANAGER" };
  withdraw = { mutate: vi.fn(), isPending: false };
  claim = { mutate: vi.fn(), isPending: false };
  handOver = { mutate: vi.fn(), isPending: false };
  q.useWithdrawReward.mockReturnValue(withdraw);
  q.useClaimReward.mockReturnValue(claim);
  q.useHandOverReward.mockReturnValue(handOver);
  q.useRewards.mockReturnValue(result(page([reward()])));
});
afterEach(cleanup);

describe("RewardsList content", () => {
  it("asks for the month and page and shows title, month, recipient, note and giver", () => {
    show();
    expect(q.useRewards).toHaveBeenCalledWith({ month: "2026-10", page: 1, pageSize: DEFAULT_PAGE_SIZE });
    expect(screen.getByText("Top recruiter")).toBeTruthy();
    expect(screen.getByText("October 2026")).toBeTruthy();
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.getByText(/· Recruiter/)).toBeTruthy();
    expect(screen.getByText("Closed five roles")).toBeTruthy();
    // 19:00 UTC is the next morning in India.
    expect(screen.getByText(/Given by Meera · 13 Oct 2026, 12:30 am/)).toBeTruthy();
  });

  it("leaves the recipient out of a recruiter's own list", () => {
    show(false);
    expect(screen.queryByText("Deepa")).toBeNull();
  });

  it("leaves out the note when there is none", () => {
    q.useRewards.mockReturnValue(result(page([reward({ note: null })])));
    show();
    expect(screen.queryByText("Closed five roles")).toBeNull();
  });

  it("shows a gift with its status and dates", () => {
    q.useRewards.mockReturnValue(
      result(page([reward({ gift: "Movie voucher", status: "HANDED_OVER", claimedAt: "2026-10-14T05:00:00.000Z", handedOverAt: "2026-10-15T05:00:00.000Z" })])),
    );
    show();
    expect(screen.getByText("Movie voucher")).toBeTruthy();
    expect(screen.getByText("Handed over")).toBeTruthy();
    expect(screen.getByText(/Claimed 14 Oct 2026, 10:30 am/)).toBeTruthy();
    expect(screen.getByText(/Handed over 15 Oct 2026, 10:30 am/)).toBeTruthy();
  });

  it("shows loading, error, No access and empty states", () => {
    q.useRewards.mockReturnValue(result(undefined, { isPending: true }));
    const { container } = show();
    expect(container.querySelectorAll("[data-slot=skeleton]")).toHaveLength(2);
    cleanup();
    q.useRewards.mockReturnValue(result(undefined, { error: new ApiError(500, ["Rewards are unavailable."]) }));
    show();
    expect(screen.getByText("Rewards are unavailable.")).toBeTruthy();
    cleanup();
    q.useRewards.mockReturnValue(result(undefined, { error: new ApiError(403, ["no"]) }));
    show();
    expect(screen.getByText("No access")).toBeTruthy();
    cleanup();
    q.useRewards.mockReturnValue(result(page([])));
    show();
    expect(screen.getByText("No rewards for October 2026")).toBeTruthy();
    expect(screen.getByText("Nothing yet.")).toBeTruthy();
  });

  it("pages and clamps a page past the end", () => {
    q.useRewards.mockReturnValue(result(page([reward()], { page: 2, total: 60 })));
    show();
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(onPage).toHaveBeenCalledWith(3);
    cleanup();
    onPage.mockClear();
    q.useRewards.mockReturnValue(result(page([], { page: 4, total: 30 })));
    show();
    expect(onPage).toHaveBeenCalledWith(2);
  });
});

describe("RewardsList who can do what", () => {
  it("lets the giver (a Manager) withdraw their own reward but not another Manager's", () => {
    show();
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeTruthy();
    cleanup();
    q.useRewards.mockReturnValue(result(page([reward({ grantedBy: { id: "other", name: "Ravi" } })])));
    show();
    expect(screen.queryByRole("button", { name: "Withdraw" })).toBeNull();
  });

  it("lets the Owner withdraw anyone's reward", () => {
    mocks.me = { id: "boss", role: "BOSS" };
    show();
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeTruthy();
  });

  it("gives a Recruiter no withdraw button", () => {
    mocks.me = { id: "r1", role: "RECRUITER" };
    show(false);
    expect(screen.queryByRole("button", { name: "Withdraw" })).toBeNull();
  });

  it("confirms a withdrawal, toasts it and closes the dialog", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    expect(screen.getByText("Withdraw this reward?")).toBeTruthy();
    expect(screen.getByText(/"Top recruiter" for Deepa will no longer be shown to anyone/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw reward" }));
    const [id, opts] = withdraw.mutate.mock.calls[0];
    expect(id).toBe("w1");
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Reward withdrawn.");
    await waitFor(() => expect(screen.queryByText("Withdraw this reward?")).toBeNull());
  });

  it("toasts the API's sentence when a withdrawal is refused", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    fireEvent.click(screen.getByRole("button", { name: "Withdraw reward" }));
    withdraw.mutate.mock.calls[0][1].onError(new ApiError(409, ["The gift is already handed over."]));
    expect(toast.error).toHaveBeenCalledWith("The gift is already handed over.");
  });

  it("keeps the reward when the person cancels", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(withdraw.mutate).not.toHaveBeenCalled();
    expect(screen.queryByText("Withdraw this reward?")).toBeNull();
  });

  it("shows a busy label on the confirm while withdrawing", () => {
    withdraw.isPending = true;
    show();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    expect((screen.getByRole("button", { name: "Withdrawing…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("RewardsList gifts", () => {
  it("lets the recipient mark their given gift as claimed", () => {
    mocks.me = { id: "r1", role: "RECRUITER" };
    q.useRewards.mockReturnValue(result(page([reward({ gift: "Voucher" })])));
    show(false);
    fireEvent.click(screen.getByRole("button", { name: "Mark as claimed" }));
    const [id, opts] = claim.mutate.mock.calls[0];
    expect(id).toBe("w1");
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Gift marked as claimed.");
    opts.onError(new ApiError(409, ["Already claimed."]));
    expect(toast.error).toHaveBeenCalledWith("Already claimed.");
    expect(screen.queryByRole("button", { name: "Mark as handed over" })).toBeNull();
  });

  it("does not offer Claim to anyone but the recipient", () => {
    q.useRewards.mockReturnValue(result(page([reward({ gift: "Voucher" })])));
    show();
    expect(screen.queryByRole("button", { name: "Mark as claimed" })).toBeNull();
  });

  it("lets the giver mark a claimed gift as handed over", () => {
    q.useRewards.mockReturnValue(result(page([reward({ gift: "Voucher", status: "CLAIMED", claimedAt: "2026-10-14T05:00:00.000Z" })])));
    show();
    fireEvent.click(screen.getByRole("button", { name: "Mark as handed over" }));
    const [id, opts] = handOver.mutate.mock.calls[0];
    expect(id).toBe("w1");
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Gift marked as handed over.");
  });

  it("does not offer hand-over to someone who did not give the reward, or a Recruiter", () => {
    q.useRewards.mockReturnValue(result(page([reward({ gift: "Voucher", status: "CLAIMED", grantedBy: { id: "other", name: "Ravi" } })])));
    show();
    expect(screen.queryByRole("button", { name: "Mark as handed over" })).toBeNull();
  });

  it("disables the gift buttons while their request runs", () => {
    mocks.me = { id: "r1", role: "RECRUITER" };
    claim.isPending = true;
    q.useRewards.mockReturnValue(result(page([reward({ gift: "Voucher" })])));
    show(false);
    expect((screen.getByRole("button", { name: "Mark as claimed" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    mocks.me = { id: "me", role: "MANAGER" };
    handOver.isPending = true;
    q.useRewards.mockReturnValue(result(page([reward({ gift: "Voucher", status: "CLAIMED" })])));
    show();
    expect((screen.getByRole("button", { name: "Mark as handed over" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
