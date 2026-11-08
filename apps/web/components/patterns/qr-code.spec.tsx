// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { QrCode } from "./qr-code";

afterEach(cleanup);

describe("QrCode", () => {
  it("draws an svg with dark modules for the text and a label", () => {
    render(<QrCode value="otpauth://totp/First%20Attempt:deepa@example.com?secret=JBSWY3DPEHPK3PXP" label="Authenticator setup code" />);
    const svg = screen.getByRole("img", { name: "Authenticator setup code" });
    expect(svg.querySelector("path")?.getAttribute("d")?.length).toBeGreaterThan(100);
  });

  it("draws nothing when the text is too long for a QR code", () => {
    const { container } = render(<QrCode value={"x".repeat(5000)} label="Too long" />);
    expect(container.querySelector("svg")).toBeNull();
  });
});
