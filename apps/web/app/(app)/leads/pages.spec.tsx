// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LeadStatusBadge } from "./_components/lead-status-badge";
import { LeadsViewSwitch } from "./_components/view-switch";
import ChannelsPage, { metadata as channelsMeta } from "./channels/page";
import DataLogPage, { metadata as dataLogMeta } from "./data-log/page";
import LeadsPage, { metadata as leadsMeta } from "./page";

vi.mock("./_components/leads-view", () => ({ LeadsView: () => <p>leads view</p> }));
vi.mock("./_components/channels-view", () => ({ ChannelsView: () => <p>channels view</p> }));
vi.mock("./data-log/_components/data-log-view", () => ({ DataLogView: () => <p>data log view</p> }));
vi.mock("@/components/patterns/module-placeholder", () => ({ moduleMetadata: (slug: string) => ({ title: slug }) }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));

afterEach(cleanup);

describe("Leads pages", () => {
  it("each page renders its view below Suspense and exports metadata", () => {
    render(<LeadsPage />);
    expect(screen.getByText("leads view")).toBeTruthy();
    expect(leadsMeta).toEqual({ title: "leads" });
    cleanup();
    render(<ChannelsPage />);
    expect(screen.getByText("channels view")).toBeTruthy();
    expect(channelsMeta.title).toBeTruthy();
    cleanup();
    render(<DataLogPage />);
    expect(screen.getByText("data log view")).toBeTruthy();
    expect(dataLogMeta.title).toBeTruthy();
  });
});

describe("LeadsViewSwitch", () => {
  it("links the three screens and marks the current one", () => {
    render(<LeadsViewSwitch current="channels" />);
    expect(screen.getByRole("link", { name: /Leads$/ }).getAttribute("href")).toBe("/leads");
    expect(screen.getByRole("link", { name: /Channels/ }).getAttribute("href")).toBe("/leads/channels");
    expect(screen.getByRole("link", { name: /Data log/ }).getAttribute("href")).toBe("/leads/data-log");
    expect(screen.getByRole("link", { name: /Channels/ }).getAttribute("aria-current")).toBeTruthy();
  });
});

describe("LeadStatusBadge", () => {
  it("says Open for a lead with no candidate and shows the candidate code once converted", () => {
    const open = render(<LeadStatusBadge lead={{ candidate: null } as never} />);
    expect(screen.getByText("Open")).toBeTruthy();
    open.unmount();
    render(<LeadStatusBadge lead={{ candidate: { id: "c1", code: 12 } } as never} />);
    expect(screen.getByText("Candidate")).toBeTruthy();
    expect(screen.getByText("CAND-0012")).toBeTruthy();
  });
});
