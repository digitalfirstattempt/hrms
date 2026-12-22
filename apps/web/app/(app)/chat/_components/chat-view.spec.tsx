// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ChatView } from "./chat-view";

const mocks = vi.hoisted(() => ({ agencyName: "Deepa Staffing" as string | null }));
vi.mock("@/lib/agency-shell", () => ({ useAgencyShell: () => ({ agencyName: mocks.agencyName, logoUrl: null }) }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "RECRUITER" }) }));
vi.mock("@/lib/chat-unread", () => ({ useChatUnread: () => undefined }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(), setParams: vi.fn() }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("./queries", () => ({ CHAT_POLL_MS: 1000, useConversations: () => ({ data: undefined, isPending: true }), useChatPeer: () => ({ data: undefined }) }));
vi.mock("./conversation-list", () => ({ ConversationList: () => null }));
vi.mock("./new-message-dialog", () => ({ NewMessageDialog: () => null }));
vi.mock("./thread", () => ({ Thread: ({ subtitle }: { subtitle: string }) => <p>{subtitle}</p> }));

beforeEach(installDomPolyfills);
afterEach(cleanup);

it.each([
  ["Deepa Staffing", "Everyone at Deepa Staffing can read this."],
  [null, "Everyone at your agency can read this."],
])("names the caller's own agency (%s) over the company chat (T-2508)", (agencyName, text) => {
  mocks.agencyName = agencyName;
  render(<ChatView />);
  expect(screen.getByText(text)).toBeTruthy();
});
