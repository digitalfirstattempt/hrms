// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Briefcase, ClipboardCheck, IndianRupee, UserSearch } from "lucide-react";
import { useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HelperPanel } from "./helper-panel";
import { PinnedRecordCard } from "./pinned-record-card";
import { WizardLayout, primaryLabel, progressWidthClass, stepProgressPercent, stepProgressText, type WizardStep, stillWrong } from "./wizard-layout";

afterEach(cleanup);

const STEPS: WizardStep[] = [
  { key: "role", label: "Client & role", subtitle: "Client, title and openings", icon: Briefcase, value: "Customer support executive" },
  { key: "profile", label: "Candidate profile", subtitle: "Who you are looking for", icon: UserSearch, value: "2 to 5 years" },
  { key: "commercials", label: "Commercials", subtitle: "Fee and who sees the job", icon: IndianRupee },
  { key: "review", label: "Review", subtitle: "Check everything, then save", icon: ClipboardCheck },
];

describe("stepProgressText", () => {
  it("names the step with its number and the total", () => {
    expect(stepProgressText(0, STEPS)).toBe("Step 1 of 4 · Client & role");
    expect(stepProgressText(3, STEPS)).toBe("Step 4 of 4 · Review");
  });

  it("clamps a step outside the flow to the first or the last", () => {
    expect(stepProgressText(-2, STEPS)).toBe("Step 1 of 4 · Client & role");
    expect(stepProgressText(9, STEPS)).toBe("Step 4 of 4 · Review");
  });

  it("reads an empty flow without throwing", () => {
    expect(stepProgressText(0, [])).toBe("Step 1 of 0 · ");
  });
});

describe("stepProgressPercent", () => {
  it("is the share of steps reached, the current one counted", () => {
    expect(stepProgressPercent(0, 4)).toBe(25);
    expect(stepProgressPercent(1, 3)).toBe(67);
    expect(stepProgressPercent(3, 4)).toBe(100);
  });

  it("is 0 for no steps and clamps out-of-range steps", () => {
    expect(stepProgressPercent(0, 0)).toBe(0);
    expect(stepProgressPercent(-1, 4)).toBe(25);
    expect(stepProgressPercent(7, 4)).toBe(100);
  });
});

describe("progressWidthClass", () => {
  it("rounds to the nearest twelfth", () => {
    expect(progressWidthClass(0)).toBe("w-0");
    expect(progressWidthClass(25)).toBe("w-1/4");
    expect(progressWidthClass(50)).toBe("w-1/2");
    expect(progressWidthClass(67)).toBe("w-2/3");
    expect(progressWidthClass(100)).toBe("w-full");
  });

  it("clamps below 0 and above 100", () => {
    expect(progressWidthClass(-10)).toBe("w-0");
    expect(progressWidthClass(140)).toBe("w-full");
  });
});

describe("primaryLabel", () => {
  it("says Continue before the last step and the final label on it", () => {
    expect(primaryLabel(0, 4, "Add requirement")).toBe("Continue");
    expect(primaryLabel(2, 4, "Add requirement", "Continue to review")).toBe("Continue to review");
    expect(primaryLabel(3, 4, "Add requirement")).toBe("Add requirement");
  });

  it("treats a one-step flow as its last step", () => {
    expect(primaryLabel(0, 1, "Save")).toBe("Save");
  });
});

function setup(over: Partial<Parameters<typeof WizardLayout>[0]> = {}) {
  const props = {
    onCancel: vi.fn(),
    onPrevious: vi.fn(),
    onContinue: vi.fn(),
    onSelect: vi.fn(),
  };
  render(
    <WizardLayout
      breadcrumb={[{ label: "Requirements", href: "/requirements" }, { label: "Add requirement" }]}
      title="Add requirement"
      subtitle="A job opening for a client."
      back={{ label: "Back to requirements", href: "/requirements" }}
      steps={STEPS}
      current={1}
      done={(i) => i === 0}
      reachable={(i) => i <= 2}
      finalLabel="Add requirement"
      {...props}
      {...over}
    >
      <label>
        Experience <input name="experience" />
      </label>
    </WizardLayout>,
  );
  return { ...props, user: userEvent.setup() };
}

describe("WizardLayout", () => {
  it("shows the breadcrumb, title, subtitle and the back link to the list", () => {
    setup();
    expect(screen.getByRole("heading", { level: 1, name: "Add requirement" })).toBeTruthy();
    expect(screen.getByText("A job opening for a client.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Requirements" }).getAttribute("href")).toBe("/requirements");
    expect(screen.getByRole("link", { name: /Back to requirements/ }).getAttribute("href")).toBe("/requirements");
  });

  it("sends the back link and the breadcrumb's parent link through onBack instead of navigating", () => {
    const onBack = vi.fn();
    setup({ onBack });
    const back = screen.getByRole("link", { name: /Back to requirements/ });
    // fireEvent returns false when the click's default (the navigation) was prevented.
    expect(fireEvent.click(back)).toBe(false);
    expect(onBack).toHaveBeenLastCalledWith("/requirements");
    const crumb = screen.getByRole("link", { name: "Requirements" });
    expect(fireEvent.click(crumb)).toBe(false);
    expect(onBack).toHaveBeenCalledTimes(2);
    // The links keep their href (open in a new tab still works).
    expect(crumb.getAttribute("href")).toBe("/requirements");
  });

  it("leaves the back link and breadcrumb as plain links without onBack", () => {
    setup();
    expect(fireEvent.click(screen.getByRole("link", { name: /Back to requirements/ }))).toBe(true);
  });

  it("lets a modified click (new tab) through even with onBack", () => {
    const onBack = vi.fn();
    setup({ onBack });
    expect(fireEvent.click(screen.getByRole("link", { name: /Back to requirements/ }), { metaKey: true })).toBe(true);
    expect(onBack).not.toHaveBeenCalled();
  });

  it("marks the current tab, ticks a done tab with its chosen value and keeps a value off a step not done", () => {
    setup();
    const tabs = within(screen.getByRole("list", { name: "Add requirement steps" })).getAllByRole("listitem");
    expect(tabs[1]?.getAttribute("aria-current")).toBe("step");
    expect(tabs[0]?.textContent).toContain("(done)");
    expect(tabs[0]?.textContent).toContain("Customer support executive");
    expect(tabs[1]?.textContent).toContain("(current)");
    // Step 2 has a value but is current, not done: no value line.
    expect(tabs[1]?.textContent).not.toContain("2 to 5 years");
    expect(tabs[2]?.textContent).toContain("Fee and who sees the job");
  });

  it("opens a reachable tab and leaves an unreached one as text", async () => {
    const { onSelect, user } = setup();
    await user.click(screen.getByRole("button", { name: /Client & role/ }));
    expect(onSelect).toHaveBeenCalledWith(0);
    await user.click(screen.getByRole("button", { name: /Commercials/ }));
    expect(onSelect).toHaveBeenCalledWith(2);
    expect(screen.queryByRole("button", { name: /Review/ })).toBeNull();
  });

  it("shows the step card with its title, subtitle, progress line and bar", () => {
    setup();
    const heading = screen.getByRole("heading", { level: 2, name: "Candidate profile" });
    expect(heading.getAttribute("aria-describedby")).toBe("wizard-progress");
    expect(screen.getByText("Step 2 of 4 · Candidate profile").id).toBe("wizard-progress");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
    expect(screen.getByLabelText("Experience")).toBeTruthy();
  });

  it("runs Cancel, Previous and Continue before the last step", async () => {
    const { onCancel, onPrevious, onContinue, user } = setup();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    await user.click(screen.getByRole("button", { name: /^Continue/ }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onPrevious).toHaveBeenCalledOnce();
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("names the primary button with continueLabel before the last step", () => {
    setup({ continueLabel: "Continue to review" });
    expect(screen.getByRole("button", { name: /Continue to review/ })).toBeTruthy();
  });

  it("shows no Previous on the first step", () => {
    setup({ current: 0 });
    expect(screen.queryByRole("button", { name: /Previous/ })).toBeNull();
  });

  it("says the final label on the last step and disables it with the pending text while saving", () => {
    setup({ current: 3 });
    expect(screen.getByRole("button", { name: "Add requirement" })).toBeTruthy();
    cleanup();
    setup({ current: 3, pending: true });
    const saving = screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement;
    expect(saving.disabled).toBe(true);
  });

  it("does not disable Continue before the last step while something is pending", () => {
    setup({ current: 1, pending: true });
    expect((screen.getByRole("button", { name: /^Continue/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("makes the primary button the form's submit button without onContinue", () => {
    setup({ onContinue: undefined });
    expect(screen.getByRole("button", { name: /^Continue/ }).getAttribute("type")).toBe("submit");
  });

  it("does not submit the surrounding form when Continue opens the step whose button is Submit (T-2405)", async () => {
    const onSubmit = vi.fn((event: FormEvent) => event.preventDefault());
    // An edit wizard: Continue on every field step, the primary button submits only on Review.
    function EditWizard() {
      const [current, setCurrent] = useState(2);
      const last = current === STEPS.length - 1;
      // A real browser renders the step change (React's microtask) before the click's default action runs; flushSync
      // does the same here, so a button that kept its element would now be type=submit and send the form.
      const onContinue = () => flushSync(() => setCurrent((c) => c + 1));
      return (
        <form onSubmit={onSubmit}>
          <WizardLayout
            breadcrumb={[{ label: "Requirements", href: "/requirements" }, { label: "Edit requirement" }]}
            title="Edit requirement"
            back={{ label: "Back to requirements", href: "/requirements" }}
            steps={STEPS}
            current={current}
            finalLabel="Save changes"
            continueLabel="Continue to review"
            onCancel={vi.fn()}
            onContinue={last ? undefined : onContinue}
          >
            <p>Step {current}</p>
          </WizardLayout>
        </form>
      );
    }
    render(<EditWizard />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^Continue to review/ }));
    expect(screen.getByRole("heading", { level: 2, name: "Review" })).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
    // The Review step's own button still saves.
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("puts extra footer actions next to Previous", () => {
    setup({ extra: <button type="button">Save draft</button> });
    expect(screen.getByRole("button", { name: "Save draft" })).toBeTruthy();
  });

  it("renders a helper panel with the step checklist and Good to know bullets", () => {
    setup({
      panel: (
        <HelperPanel
          icon={Briefcase}
          title="A new requirement"
          line="A job opening for a client."
          steps={STEPS}
          current={1}
          done={(i) => i === 0}
          tips={["Recruiters never see the client fee.", "A confidential client stays hidden."]}
        />
      ),
    });
    const panel = screen.getByRole("complementary", { name: "Help" });
    expect(within(panel).getByText("A new requirement")).toBeTruthy();
    const items = within(within(panel).getByRole("list", { name: "Steps" })).getAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(items[0]?.textContent).toContain("(done)");
    expect(items[1]?.textContent).not.toContain("(done)");
    expect(within(panel).getByText("Good to know")).toBeTruthy();
    expect(within(panel).getByText("Recruiters never see the client fee.")).toBeTruthy();
  });

  it("leaves the Good to know box out when there are no tips", () => {
    render(<HelperPanel icon={Briefcase} title="A new vendor" line="A partner." steps={STEPS} current={0} done={() => false} tips={[]} />);
    expect(screen.queryByText("Good to know")).toBeNull();
  });

  it("renders a pinned record with its rows and a Change link", async () => {
    const onChange = vi.fn();
    const { user } = setup({
      panel: (
        <PinnedRecordCard
          icon={Briefcase}
          overline="Job"
          title="Customer support executive"
          code="REQ-0012"
          rows={[
            { label: "Client", value: "Deepa Mills" },
            { label: "Location", value: null },
          ]}
          onChange={onChange}
        />
      ),
    });
    const card = screen.getByRole("complementary", { name: "Job: Customer support executive" });
    expect(within(card).getByText("REQ-0012")).toBeTruthy();
    expect(within(card).getByText("Deepa Mills")).toBeTruthy();
    expect(within(card).getByText("Not stated")).toBeTruthy();
    await user.click(within(card).getByRole("button", { name: "Change" }));
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("shows no Change link on a pinned record that cannot change", () => {
    render(<PinnedRecordCard icon={Briefcase} overline="Job" title="Deepa role" rows={[]} />);
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
  });

  it("keeps every breadcrumb item and separator a direct child of the list (no li inside li)", () => {
    setup({ breadcrumb: [{ label: "Home", href: "/" }, { label: "Requirements", href: "/requirements" }, { label: "Add requirement" }] });
    const list = screen.getByRole("link", { name: "Requirements" }).closest("ol");
    expect(list).toBeTruthy();
    expect(list?.querySelectorAll("li li")).toHaveLength(0);
    // Two separators between three crumbs, each beside the items.
    expect(list?.querySelectorAll(":scope > li[role=presentation]")).toHaveLength(2);
  });

  it("gives the step tabs' scroll box a positioning context so the hidden labels cannot widen the page", () => {
    setup();
    const box = screen.getByRole("list", { name: "Add requirement steps" }).parentElement;
    expect(box?.className).toContain("overflow-x-auto");
    expect(box?.className).toContain("relative");
  });
});

describe("stillWrong (T-2395)", () => {
  it("drops the error of a field that became valid and keeps the others", () => {
    expect(stillWrong({ name: "Enter the full name.", phone: "Enter the mobile number." }, { phone: "Enter the mobile number." })).toEqual({ phone: "Enter the mobile number." });
  });

  it("clears everything once the step passes", () => {
    expect(stillWrong({ name: "Enter the full name.", phone: "Enter the mobile number." }, {})).toEqual({});
  });

  it("shows the check's current sentence for a field that is still wrong", () => {
    expect(stillWrong({ phone: "Enter the mobile number." }, { phone: "Enter a 10-digit mobile number." })).toEqual({ phone: "Enter a 10-digit mobile number." });
  });

  it("never adds an error the person has not been shown", () => {
    expect(stillWrong({ name: "Enter the full name." }, { name: "Enter the full name.", email: "Enter a valid email address." })).toEqual({ name: "Enter the full name." });
    expect(stillWrong({}, { email: "Enter a valid email address." })).toEqual({});
  });
});
