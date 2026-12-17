// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DetailList } from "./detail-list";

afterEach(cleanup);

function valueOf(label: string) {
  return screen.getByText(label).nextElementSibling;
}

describe("DetailList", () => {
  it("shows each label with its value, 0 included", () => {
    render(<DetailList items={[{ label: "City", value: "Pune" }, { label: "Openings", value: 0 }]} />);
    expect(valueOf("City")?.textContent).toBe("Pune");
    expect(valueOf("Openings")?.textContent).toBe("0");
  });

  it("shows a muted — for empty values", () => {
    render(<DetailList items={[{ label: "IFSC", value: null }, { label: "Branch", value: "  " }, { label: "Holder" }, { label: "UPI", value: false }]} />);
    for (const label of ["IFSC", "Branch", "Holder", "UPI"]) {
      expect(valueOf(label)?.textContent).toBe("—");
      expect(valueOf(label)?.className).toContain("text-muted-foreground");
    }
  });

  it("leaves out false, null and undefined items", () => {
    const hideFee = true;
    render(<DetailList items={[{ label: "Name", value: "Deepa" }, !hideFee && { label: "Fee", value: "₹100" }, null, undefined]} />);
    expect(screen.queryByText("Fee")).toBeNull();
    expect(screen.getAllByRole("term")).toHaveLength(1);
  });

  it("renders nothing when every item is left out", () => {
    const { container } = render(<DetailList title="Bank" items={[false, null]} />);
    expect(container.innerHTML).toBe("");
  });

  it("uses two columns by default and one with columns={1}", () => {
    const { container, rerender } = render(<DetailList items={[{ label: "A", value: "1" }]} />);
    expect(container.querySelector("dl")?.className).toContain("sm:grid-cols-2");
    rerender(<DetailList columns={1} items={[{ label: "A", value: "1" }]} />);
    expect(container.querySelector("dl")?.className).not.toContain("sm:grid-cols-2");
  });

  it("marks mono and wide items", () => {
    render(<DetailList items={[{ label: "GSTIN", value: "27ABCDE1234F1Z5", mono: true }, { label: "Address", value: "Pune", wide: true }]} />);
    expect(valueOf("GSTIN")?.className).toContain("font-mono");
    expect(screen.getByText("Address").parentElement?.className).toContain("sm:col-span-full");
  });

  it("draws an empty mono value in the normal font, like other empty values", () => {
    render(<DetailList items={[{ label: "GSTIN", value: null, mono: true }]} />);
    expect(valueOf("GSTIN")?.textContent).toBe("—");
    expect(valueOf("GSTIN")?.className).not.toContain("font-mono");
  });

  it("puts a titled group in a labelled section", () => {
    render(<DetailList title="Contact" items={[{ label: "Phone", value: "98" }]} />);
    expect(screen.getByRole("region", { name: "Contact" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Contact" })).toBeTruthy();
  });
});
