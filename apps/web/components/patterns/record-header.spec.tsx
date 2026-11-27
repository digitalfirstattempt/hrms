// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Mail, Phone, User } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "./status-badge";
import { MAX_RECORD_KPIS, RecordHeader, initials } from "./record-header";

// StatusBadge's file reads the agency's stage names through the API client; the header never shows a stage.
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("initials", () => {
  it("takes the first letter of the first two words", () => {
    expect(initials("Deepa Rao")).toBe("DR");
    expect(initials("deepa rao kumar")).toBe("DR");
  });

  it("takes one letter for one word and ignores extra spaces", () => {
    expect(initials("  deepa   ")).toBe("D");
    expect(initials("Deepa   Rao")).toBe("DR");
  });

  it("is ? for a blank name", () => {
    expect(initials("")).toBe("?");
    expect(initials("   ")).toBe("?");
  });
});

describe("RecordHeader", () => {
  it("shows the name as the heading, the status, the initials and 'code · type'", () => {
    render(<RecordHeader name="Deepa Rao" status={<StatusBadge tone="warning">Pending</StatusBadge>} code="VEN-0007" type="Agency" />);
    expect(screen.getByRole("heading", { level: 1, name: "Deepa Rao" })).toBeTruthy();
    expect(screen.getByText("Pending")).toBeTruthy();
    expect(screen.getByText("DR")).toBeTruthy();
    expect(screen.getByText("VEN-0007").className).toContain("font-mono");
    expect(screen.getByText("VEN-0007").parentElement?.textContent).toBe("VEN-0007 · Agency");
  });

  it("shows only the code or only the type without the dot", () => {
    const { rerender, container } = render(<RecordHeader name="Deepa" code="VEN-0007" />);
    expect(screen.getByText("VEN-0007")).toBeTruthy();
    expect(container.textContent).not.toContain("·");
    rerender(<RecordHeader name="Deepa" type="Freelancer" />);
    expect(screen.getByText("Freelancer")).toBeTruthy();
    expect(container.textContent).not.toContain("·");
  });

  it("has no subtitle, contacts, KPIs or actions when none is passed", () => {
    const { container } = render(<RecordHeader name="Deepa" code={null} type="" />);
    expect(container.querySelector("p")).toBeNull();
    expect(screen.queryByRole("list", { name: "Contact" })).toBeNull();
    expect(container.querySelector("dl")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("lists contact items with a spoken label and leaves out empty ones", () => {
    render(
      <RecordHeader
        name="Deepa"
        contacts={[
          { icon: Phone, label: "Phone", text: "98765 43210" },
          { icon: Mail, label: "Email", text: "" },
          { icon: User, label: "Recruiter", text: null },
        ]}
      />,
    );
    const items = within(screen.getByRole("list", { name: "Contact" })).getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toBe("Phone: 98765 43210");
  });

  it("drops the contact row when every item is empty", () => {
    render(<RecordHeader name="Deepa" contacts={[{ icon: Mail, label: "Email" }]} />);
    expect(screen.queryByRole("list", { name: "Contact" })).toBeNull();
  });

  it("shows at most four KPI tiles and marks the highlighted one", () => {
    const kpis = [1, 2, 3, 4, 5].map((n) => ({ label: `Tile ${n}`, value: String(n * 10), highlight: n === 2 }));
    const { container } = render(<RecordHeader name="Deepa" kpis={kpis} />);
    expect(MAX_RECORD_KPIS).toBe(4);
    expect(container.querySelectorAll("dt")).toHaveLength(4);
    expect(screen.queryByText("Tile 5")).toBeNull();
    const highlighted = container.querySelectorAll("[data-highlight]");
    expect(highlighted).toHaveLength(1);
    expect(highlighted[0]?.textContent).toBe("Tile 220");
  });

  it("renders a 0 KPI value", () => {
    render(<RecordHeader name="Deepa" kpis={[{ label: "Jobs", value: 0 }]} />);
    expect(screen.getByText("0")).toBeTruthy();
  });

  it("renders the secondary and primary actions it is given, without a More menu", () => {
    render(<RecordHeader name="Deepa" secondaryAction={<Button variant="outline">View documents</Button>} primaryAction={<Button>Edit</Button>} />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["View documents", "Edit"]);
  });

  it("opens More actions and runs the chosen row", async () => {
    const suspend = vi.fn();
    const archive = vi.fn();
    const user = userEvent.setup();
    render(
      <RecordHeader
        name="Deepa"
        moreActions={[
          { label: "Suspend", onSelect: suspend },
          { label: "Archive", onSelect: archive, destructive: true },
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "More actions" }));
    const archiveItem = screen.getByRole("menuitem", { name: "Archive" });
    expect(archiveItem.getAttribute("data-variant")).toBe("destructive");
    expect(screen.getByRole("menuitem", { name: "Suspend" }).getAttribute("data-variant")).toBe("default");
    await user.click(archiveItem);
    expect(archive).toHaveBeenCalledTimes(1);
    expect(suspend).not.toHaveBeenCalled();
  });

  it("does not run a disabled More actions row", async () => {
    const suspend = vi.fn();
    const user = userEvent.setup();
    render(<RecordHeader name="Deepa" moreActions={[{ label: "Suspend", onSelect: suspend, disabled: true }]} />);
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Suspend" }));
    expect(suspend).not.toHaveBeenCalled();
  });
});
