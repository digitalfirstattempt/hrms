// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Building2 } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InfoCard, isEmptyValue } from "./info-card";

afterEach(cleanup);

function valueOf(label: string) {
  return screen.getByText(label).nextElementSibling?.textContent;
}

describe("isEmptyValue", () => {
  it("is true for missing, null, false, empty and blank values", () => {
    for (const value of [undefined, null, false, "", "   "]) expect(isEmptyValue(value)).toBe(true);
  });

  it("is false for 0, text and elements", () => {
    expect(isEmptyValue(0)).toBe(false);
    expect(isEmptyValue("Pune")).toBe(false);
    expect(isEmptyValue(<span>x</span>)).toBe(false);
  });
});

describe("InfoCard", () => {
  it("shows the title and each label with its value", () => {
    render(<InfoCard title="Business details" icon={Building2} rows={[{ label: "City", value: "Pune" }, { label: "Openings", value: 0 }]} />);
    expect(screen.getByText("Business details")).toBeTruthy();
    expect(valueOf("City")).toBe("Pune");
    expect(valueOf("Openings")).toBe("0");
  });

  it("shows — for an empty value", () => {
    render(
      <InfoCard
        title="Bank"
        icon={Building2}
        rows={[{ label: "IFSC", value: null }, { label: "Branch", value: "" }, { label: "Holder" }, { label: "UPI", value: "  " }]}
      />,
    );
    for (const label of ["IFSC", "Branch", "Holder", "UPI"]) expect(valueOf(label)).toBe("—");
  });

  it("adds Verified only to rows that ask for it and have a value", () => {
    render(
      <InfoCard
        title="KYC"
        icon={Building2}
        rows={[
          { label: "PAN", value: "ABCDE1234F", verified: true },
          { label: "GSTIN", value: "27ABCDE1234F1Z5" },
          { label: "Aadhaar", value: null, verified: true },
        ]}
      />,
    );
    expect(screen.getAllByText("Verified")).toHaveLength(1);
    expect(valueOf("PAN")).toBe("ABCDE1234FVerified");
    expect(valueOf("GSTIN")).toBe("27ABCDE1234F1Z5");
    expect(valueOf("Aadhaar")).toBe("—");
  });

  it("has no Edit button without onEdit", () => {
    render(<InfoCard title="Business details" icon={Building2} rows={[]} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("runs onEdit from the Edit button named after the card", async () => {
    const onEdit = vi.fn();
    const user = userEvent.setup();
    render(<InfoCard title="Business details" icon={Building2} rows={[]} onEdit={onEdit} />);
    const edit = screen.getByRole("button", { name: "Edit business details" });
    expect(edit.textContent).toBe("Edit");
    await user.click(edit);
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("takes a custom Edit label", () => {
    render(<InfoCard title="Bank" icon={Building2} rows={[]} onEdit={() => undefined} editLabel="Change bank account" />);
    expect(screen.getByRole("button", { name: "Change bank account" })).toBeTruthy();
  });
});
