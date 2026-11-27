// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FileText } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ExportMenu } from "./export-menu";
import { PeriodSelect } from "./period-select";

const nav = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/reports",
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ replace: nav.replace }),
}));

beforeEach(() => {
  installDomPolyfills();
  nav.search = "";
  nav.replace.mockReset();
});
afterEach(cleanup);

describe("PeriodSelect", () => {
  it("shows This month by default and no custom range", () => {
    render(<PeriodSelect />);
    expect(screen.getByRole("combobox", { name: "Period" }).textContent).toContain("This month");
    expect(screen.queryByLabelText("Period from")).toBeNull();
  });

  it("writes the choice to the URL and goes back to page 1, clearing custom ends", async () => {
    nav.search = "page=3&from=2026-11-01&q=Deepa";
    render(<PeriodSelect />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "Period" }));
    await user.click(screen.getByRole("option", { name: "This quarter" }));
    expect(nav.replace).toHaveBeenCalledWith("/reports?q=Deepa&period=this-quarter", { scroll: false });
  });

  it("removes the param when the default is chosen again", async () => {
    nav.search = "period=last-month";
    render(<PeriodSelect />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "Period" }));
    await user.click(screen.getByRole("option", { name: "This month" }));
    expect(nav.replace).toHaveBeenCalledWith("/reports", { scroll: false });
  });

  it("keeps the ends when Custom range is chosen", async () => {
    nav.search = "from=2026-11-01";
    render(<PeriodSelect />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "Period" }));
    await user.click(screen.getByRole("option", { name: "Custom range" }));
    expect(nav.replace).toHaveBeenCalledWith("/reports?from=2026-11-01&period=custom", { scroll: false });
  });

  it("shows the date range for Custom and writes each end to its own param", async () => {
    nav.search = "p=custom&a=2026-11-01";
    render(<PeriodSelect param="p" fromParam="a" toParam="b" />);
    const from = screen.getByLabelText("Period from") as HTMLInputElement;
    expect(from.value).toBe("2026-11-01");
    const to = screen.getByLabelText("Period to");
    await userEvent.setup().type(to, "2026-11-30");
    expect(nav.replace).toHaveBeenLastCalledWith("/reports?p=custom&a=2026-11-01&b=2026-11-30", { scroll: false });
  });

  it("reads an unknown period as the fallback", () => {
    nav.search = "period=forever";
    render(<PeriodSelect fallback="last-month" />);
    expect(screen.getByRole("combobox", { name: "Period" }).textContent).toContain("Last month");
  });
});

describe("ExportMenu", () => {
  it("opens the passed items and runs the chosen one", async () => {
    const pdf = vi.fn();
    const excel = vi.fn();
    render(<ExportMenu items={[{ label: "Excel", onSelect: excel }, { label: "PDF", icon: FileText, onSelect: pdf }]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Export" }));
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Excel", "PDF"]);
    await user.click(screen.getByRole("menuitem", { name: "PDF" }));
    expect(pdf).toHaveBeenCalledTimes(1);
    expect(excel).not.toHaveBeenCalled();
  });

  it("does not run a disabled item", async () => {
    const pdf = vi.fn();
    render(<ExportMenu items={[{ label: "PDF", onSelect: pdf, disabled: true }]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Export" }));
    await user.click(screen.getByRole("menuitem", { name: "PDF" }));
    expect(pdf).not.toHaveBeenCalled();
  });

  it("takes its own label and can be disabled", () => {
    render(<ExportMenu label="Download" disabled items={[{ label: "PDF", onSelect: () => undefined }]} />);
    expect((screen.getByRole("button", { name: "Download" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("renders nothing with no items", () => {
    const { container } = render(<ExportMenu items={[]} />);
    expect(container.innerHTML).toBe("");
  });
});
