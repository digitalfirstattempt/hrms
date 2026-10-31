import { describe, expect, it } from "vitest";
import { whatsappLink } from "./whatsapp";

describe("whatsappLink", () => {
  it.each([
    ["9876543210", "https://wa.me/919876543210"],
    ["+91 98765-43210", "https://wa.me/919876543210"],
    ["919876543210", "https://wa.me/919876543210"],
    ["09876543210", "https://wa.me/919876543210"],
  ])("puts %s in India format", (phone, link) => {
    expect(whatsappLink(phone)).toBe(link);
  });

  it.each(["", "12345", "5876543210", "98765432101234", "abc"])("gives no link for %j", (phone) => {
    expect(whatsappLink(phone)).toBeNull();
  });

  it("adds the starting message, trimmed and encoded", () => {
    expect(whatsappLink("9876543210", "  Hi Deepa & team, 100% sure? ")).toBe(
      "https://wa.me/919876543210?text=Hi%20Deepa%20%26%20team%2C%20100%25%20sure%3F",
    );
  });

  it("leaves the text out when the message is empty", () => {
    expect(whatsappLink("9876543210", "   ")).toBe("https://wa.me/919876543210");
    expect(whatsappLink("9876543210", undefined)).toBe("https://wa.me/919876543210");
  });
});
