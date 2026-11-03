import { describe, expect, it } from "vitest";
import { canWriteClients, clientCode } from "./format";

describe("clients format", () => {
  it("pads the client code to four digits", () => {
    expect(clientCode(1)).toBe("CLI-0001");
    expect(clientCode(42)).toBe("CLI-0042");
    expect(clientCode(12345)).toBe("CLI-12345");
  });

  it("lets only the Owner and Managers write clients", () => {
    expect(canWriteClients("BOSS")).toBe(true);
    expect(canWriteClients("MANAGER")).toBe(true);
    expect(canWriteClients("TL")).toBe(false);
    expect(canWriteClients("RECRUITER")).toBe(false);
    expect(canWriteClients("ACCOUNTS")).toBe(false);
  });
});
