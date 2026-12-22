import { describe, expect, it, vi } from "vitest";
import { listParamsUrl, pageParam, useListParams, readListRange } from "./list-params";

const replaceMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock }),
  usePathname: () => "/clients",
  useSearchParams: () => new URLSearchParams("page=2&q=Deepa"),
}));

describe("listParamsUrl", () => {
  it("sets a key and keeps the others", () => {
    expect(listParamsUrl("/clients", new URLSearchParams("status=ACTIVE"), { q: "Deepa" })).toBe("/clients?status=ACTIVE&q=Deepa");
  });

  it("replaces a key that is already there", () => {
    expect(listParamsUrl("/clients", new URLSearchParams("q=old&page=3"), { q: "new" })).toBe("/clients?q=new&page=3");
  });

  it("removes a key for null and for an empty string", () => {
    expect(listParamsUrl("/clients", new URLSearchParams("q=Deepa&page=2&status=ACTIVE"), { page: null, q: "" })).toBe("/clients?status=ACTIVE");
  });

  it("drops the question mark when no key is left", () => {
    expect(listParamsUrl("/clients", new URLSearchParams("page=2"), { page: null })).toBe("/clients");
    expect(listParamsUrl("/clients", new URLSearchParams(), {})).toBe("/clients");
  });

  it("applies several changes at once", () => {
    expect(listParamsUrl("/payments", new URLSearchParams("tab=outstanding&q=x&page=4"), { tab: null, q: null, page: null, month: "2026-10" })).toBe(
      "/payments?month=2026-10",
    );
  });

  it("encodes values", () => {
    expect(listParamsUrl("/candidates", new URLSearchParams(), { q: "Deepa & co" })).toBe("/candidates?q=Deepa+%26+co");
  });

  it("does not change the params it was given", () => {
    const current = new URLSearchParams("q=Deepa");
    listParamsUrl("/clients", current, { q: null, page: "2" });
    expect(current.toString()).toBe("q=Deepa");
  });
});

describe("pageParam", () => {
  it("reads a page number", () => {
    expect(pageParam("1")).toBe(1);
    expect(pageParam("7")).toBe(7);
  });

  it("falls back to page 1 for a missing or unusable value", () => {
    expect(pageParam(null)).toBe(1);
    expect(pageParam("")).toBe(1);
    expect(pageParam("abc")).toBe(1);
    expect(pageParam("0")).toBe(1);
    expect(pageParam("-3")).toBe(1);
  });
});

describe("useListParams", () => {
  it("reads parameters and calls router.replace on setParams", () => {
    const params = useListParams();
    expect(params.page).toBe(2);
    expect(params.get("q")).toBe("Deepa");
    expect(params.get("status")).toBe("");

    params.setParams({ q: "New", page: "1" });
    expect(replaceMock).toHaveBeenCalledWith("/clients?page=1&q=New", { scroll: false });
  });
});

describe("readListRange (T-2462)", () => {
  it("reads a valid range", () => {
    expect(readListRange(new URLSearchParams("from=2026-12-07&to=2026-12-13"))).toEqual({ from: "2026-12-07", to: "2026-12-13" });
    expect(readListRange(new URLSearchParams("from=2026-12-07&to=2026-12-07"))).toEqual({ from: "2026-12-07", to: "2026-12-07" });
  });

  it.each(["", "from=2026-12-07", "to=2026-12-07", "from=2026-12-08&to=2026-12-07", "from=junk&to=2026-12-07", "from=2026-12-07&to=2026-13-40"])(
    "has no range for %s",
    (query) => {
      expect(readListRange(new URLSearchParams(query))).toBeUndefined();
    },
  );
});
