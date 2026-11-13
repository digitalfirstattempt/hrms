// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ActivityBadges } from "./activity-badges";
import { RecipientPicker } from "./recipient-picker";
import { TargetMeter } from "./target-meter";

const q = vi.hoisted(() => ({ useRecipients: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("@/lib/api/client", () => ({ api: {} }));

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("TargetMeter", () => {
  it("shows actual of target with a progress bar", () => {
    render(<TargetMeter label="Deepa joinings" actual={3} target={4} />);
    expect(screen.getByText("3 of 4")).toBeTruthy();
    const bar = screen.getByRole("progressbar", { name: "Deepa joinings: 3 of 4" }) as HTMLProgressElement;
    expect(bar.value).toBe(75);
  });

  it("caps the bar at 100 when the target is beaten", () => {
    render(<TargetMeter label="Over" actual={9} target={4} />);
    expect((screen.getByRole("progressbar") as HTMLProgressElement).value).toBe(100);
  });

  it("shows only the number, with no bar, when there is no target", () => {
    render(<TargetMeter label="None" actual={7} target={0} />);
    expect(screen.getByText("7")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});

describe("ActivityBadges", () => {
  it("renders nothing without badges", () => {
    const { container } = render(<ActivityBadges badges={[]} />);
    expect(container.textContent).toBe("");
  });

  it("lists each badge with its description as a tooltip", () => {
    render(<ActivityBadges badges={["FIRST_JOINING", "FIVE_JOININGS", "TOP_OF_MONTH"]} />);
    const list = screen.getByRole("list", { name: "Badges" });
    expect(list.querySelectorAll("li")).toHaveLength(3);
    expect(screen.getByText("First joining")).toBeTruthy();
    expect(screen.getByText("5 joinings in a month")).toBeTruthy();
    expect(screen.getByText("First joining").closest("li")?.getAttribute("title")).toBe("Their first ever joining is dated in this month.");
  });
});

describe("RecipientPicker", () => {
  const people = { data: { items: [{ id: "u1", name: "Deepa", role: "RECRUITER" }, { id: "u2", name: "Asha", role: "TL" }] }, isPending: false, error: null };

  it("lists the people with their role and picks one", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    q.useRecipients.mockReturnValue(people);
    render(<RecipientPicker id="who" value="u2" onChange={onChange} />);
    expect(screen.getByRole("button", { name: /Asha/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Deepa/ }).getAttribute("aria-pressed")).toBe("false");
    await user.click(screen.getByRole("button", { name: /Deepa/ }));
    expect(onChange).toHaveBeenCalledWith("u1");
    expect(screen.getByText("Team Lead")).toBeTruthy();
  });

  it("searches with the typed name", async () => {
    const user = userEvent.setup();
    q.useRecipients.mockReturnValue(people);
    render(<RecipientPicker id="who" value="" onChange={vi.fn()} />);
    await user.type(screen.getByPlaceholderText("Search by name"), " Dee ");
    await vi.waitFor(() => expect(q.useRecipients).toHaveBeenLastCalledWith("Dee"));
  });

  it("marks the box invalid with the field's message", () => {
    q.useRecipients.mockReturnValue(people);
    render(<RecipientPicker id="who" value="" onChange={vi.fn()} error="Choose who gets the reward." />);
    expect(screen.getByPlaceholderText("Search by name").getAttribute("aria-invalid")).toBe("true");
  });

  it("shows loading, empty and error states", () => {
    q.useRecipients.mockReturnValue({ data: undefined, isPending: true, error: null });
    const { rerender } = render(<RecipientPicker id="who" value="" onChange={vi.fn()} />);
    expect(screen.getByText("Loading…")).toBeTruthy();
    q.useRecipients.mockReturnValue({ data: { items: [] }, isPending: false, error: null });
    rerender(<RecipientPicker id="who" value="" onChange={vi.fn()} />);
    expect(screen.getByText(/No one found/)).toBeTruthy();
    q.useRecipients.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["x"]) });
    rerender(<RecipientPicker id="who" value="" onChange={vi.fn()} />);
    expect(screen.getByText("Could not load people. Try again.")).toBeTruthy();
  });
});
