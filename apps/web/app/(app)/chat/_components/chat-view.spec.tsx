// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ChatView } from "./chat-view";
import { previewLine } from "./format";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "BOSS",
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role, name: "Deepa Owner" }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, get: (k: string) => mocks.q.get(k) ?? "", setParams: mocks.setParams }) }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });

const peer = (id: string, name: string, role = "RECRUITER") => ({ id, name, role });
const msg = (id: string, body: string, sender = peer("p1", "Deepa Recruiter"), createdAt = "2026-11-12T10:00:00.000Z") => ({ id, body, createdAt, sender });

type Routes = {
  conversations?: unknown;
  messages?: (query: { peerId?: string; page: number }) => unknown;
  people?: unknown;
  peerLookup?: unknown;
};
const base = {
  company: { lastMessage: null, unread: 0 },
  items: [] as unknown[],
  total: 0,
  page: 1,
  pageSize: 20,
};

function route(routes: Routes) {
  mocks.api.GET.mockImplementation((path: string, opts?: { params?: { query?: { peerId?: string; page: number } } }) => {
    if (path === "/chat/conversations") return Promise.resolve(routes.conversations === undefined ? ok(base) : (routes.conversations as never));
    if (path === "/chat/messages") {
      const query = opts?.params?.query ?? { page: 1 };
      return Promise.resolve(routes.messages ? (routes.messages(query) as never) : ok({ items: [], total: 0, page: 1, pageSize: 20 }));
    }
    if (path === "/chat/unread") return Promise.resolve(ok({ total: 0 }));
    if (path === "/employees") return Promise.resolve(routes.people === undefined ? ok({ items: [], total: 0, page: 1, pageSize: 9 }) : (routes.people as never));
    if (path === "/employees/{id}") return Promise.resolve(routes.peerLookup === undefined ? fail(404, "Not found") : (routes.peerLookup as never));
    return Promise.resolve(ok({}));
  });
}

function renderView() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ChatView />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "BOSS";
  route({});
});
afterEach(cleanup);

describe("previewLine", () => {
  const last = { senderId: "p1", senderName: "Deepa Recruiter", body: "Hello", createdAt: "2026-11-12T10:00:00.000Z" };
  it("covers an empty conversation, your own message, the channel and a direct one", () => {
    expect(previewLine(null, "me", false)).toBe("No messages yet.");
    expect(previewLine({ ...last, senderId: "me" }, "me", true)).toBe("You: Hello");
    expect(previewLine(last, "me", true)).toBe("Deepa Recruiter: Hello");
    expect(previewLine(last, "me", false)).toBe("Hello");
  });
});

describe("conversation list", () => {
  it("shows the company channel first with unread count, and each direct conversation", async () => {
    route({
      conversations: ok({
        company: { lastMessage: { senderId: "p2", senderName: "Deepa Manager", body: "Standup at 10", createdAt: "2026-11-12T09:00:00.000Z" }, unread: 3 },
        items: [
          { peer: peer("p1", "Deepa Recruiter"), peerArchived: false, unread: 120, lastMessage: { senderId: "me", senderName: "Deepa Owner", body: "Thanks", createdAt: "2026-11-12T10:00:00.000Z" } },
          { peer: peer("p3", "Deepa Old"), peerArchived: true, unread: 0, lastMessage: { senderId: "p3", senderName: "Deepa Old", body: "Bye", createdAt: "2026-11-11T10:00:00.000Z" } },
        ],
        total: 2,
        page: 1,
        pageSize: 20,
      }),
    });
    renderView();
    const list = await screen.findByRole("list", { name: "Conversations" });
    expect(within(list).getByText("Deepa Manager: Standup at 10")).toBeTruthy();
    expect(within(list).getByLabelText("3 unread")).toBeTruthy();
    expect(within(list).getByLabelText("120 unread").textContent).toBe("99+");
    expect(within(list).getByText("You: Thanks")).toBeTruthy();
    expect(within(list).getByText("Deepa Old (archived)")).toBeTruthy();
    expect(screen.queryByText(/No direct messages yet/)).toBeNull();
  });

  it("says there are no direct messages yet, and no pager for one page", async () => {
    renderView();
    expect(await screen.findByText(/No direct messages yet/)).toBeTruthy();
    expect(screen.getByText("No messages yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });

  it("opens a conversation through the URL when one is picked", async () => {
    route({
      conversations: ok({
        company: base.company,
        items: [{ peer: peer("p1", "Deepa Recruiter"), peerArchived: false, unread: 0, lastMessage: { senderId: "p1", senderName: "Deepa Recruiter", body: "Hi", createdAt: "2026-11-12T10:00:00.000Z" } }],
        total: 1,
        page: 1,
        pageSize: 20,
      }),
    });
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Deepa Recruiter/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ with: "p1" });
    await user.click(screen.getByRole("button", { name: /Company chat/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ with: "company" });
  });

  it("shows the API's sentence when the list fails and retries on request", async () => {
    route({ conversations: fail(500, "The chat service is down.") });
    renderView();
    expect(await screen.findByText("The chat service is down.")).toBeTruthy();
    route({});
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/No direct messages yet/)).toBeTruthy();
  });

  it("pages through a long list of conversations", async () => {
    route({
      conversations: ok({
        company: base.company,
        items: [{ peer: peer("p1", "Deepa Recruiter"), peerArchived: false, unread: 0, lastMessage: { senderId: "p1", senderName: "Deepa Recruiter", body: "Hi", createdAt: "2026-11-12T10:00:00.000Z" } }],
        total: 45,
        page: 1,
        pageSize: 20,
      }),
    });
    renderView();
    const user = userEvent.setup();
    await screen.findByRole("list", { name: "Conversations" });
    await user.click(screen.getByRole("button", { name: /next/i }));
    await waitFor(() => expect(mocks.api.GET).toHaveBeenCalledWith("/chat/conversations", { params: { query: { page: 2, pageSize: 20 } } }));
  });
});

describe("the company channel", () => {
  it("shows the empty channel with a greeting hint", async () => {
    renderView();
    expect(await screen.findByText("No messages yet")).toBeTruthy();
    expect(screen.getByText("Say hello to everyone.")).toBeTruthy();
    expect(screen.getByText("Everyone at First Attempt can read this.")).toBeTruthy();
  });

  it("prints other people's messages with name and role, and the Owner can remove one", async () => {
    route({ messages: () => ok({ items: [msg("m2", "Second"), msg("m1", "First", peer("me", "Deepa Owner", "BOSS"))], total: 2, page: 1, pageSize: 20 }) });
    renderView();
    const messages = await screen.findByRole("list", { name: "Messages" });
    const items = within(messages).getAllByRole("listitem");
    expect(items[0]?.textContent).toContain("First");
    expect(items[1]?.textContent).toContain("Deepa Recruiter");
    expect(items[1]?.textContent).toContain("Recruiter");
    mocks.api.POST.mockResolvedValue(ok({}));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Remove message from Deepa Recruiter" }));
    await user.click(screen.getByRole("button", { name: "Remove message" }));
    expect(mocks.api.POST).toHaveBeenCalledWith("/chat/messages/{id}/archive", { params: { path: { id: "m2" } } });
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Message removed."));
  });

  it("toasts the API's refusal when a message cannot be removed, and cancel closes the dialog", async () => {
    route({ messages: () => ok({ items: [msg("m2", "Second")], total: 1, page: 1, pageSize: 20 }) });
    renderView();
    mocks.api.POST.mockResolvedValue(fail(403, "Only the Owner can remove messages."));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove message from Deepa Recruiter" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Remove this message?")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Remove message from Deepa Recruiter" }));
    await user.click(screen.getByRole("button", { name: "Remove message" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("Only the Owner can remove messages."));
  });

  it("gives a Recruiter no remove buttons", async () => {
    mocks.role = "RECRUITER";
    route({ messages: () => ok({ items: [msg("m2", "Second")], total: 1, page: 1, pageSize: 20 }) });
    renderView();
    await screen.findByText("Second");
    expect(screen.queryByRole("button", { name: /Remove message from/ })).toBeNull();
  });

  it("marks the newest message read once when there are unread ones", async () => {
    route({
      conversations: ok({ ...base, company: { lastMessage: null, unread: 2 } }),
      messages: () => ok({ items: [msg("m2", "Second"), msg("m1", "First")], total: 2, page: 1, pageSize: 20 }),
    });
    mocks.api.POST.mockResolvedValue(ok({ total: 0 }));
    renderView();
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/chat/read", { body: { messageId: "m2", peerId: undefined } }));
    expect(mocks.api.POST).toHaveBeenCalledTimes(1);
  });

  it("does not mark anything read when nothing is unread", async () => {
    route({ messages: () => ok({ items: [msg("m1", "First")], total: 1, page: 1, pageSize: 20 }) });
    renderView();
    await screen.findByText("First");
    expect(mocks.api.POST).not.toHaveBeenCalled();
  });

  it("shows the API's sentence when the thread fails to load", async () => {
    route({ messages: () => fail(500, "Messages are unavailable.") });
    renderView();
    expect(await screen.findByText("Messages are unavailable.")).toBeTruthy();
  });

  it("loads older messages above, keeping each message once", async () => {
    route({
      messages: ({ page }) =>
        page === 1
          ? ok({ items: [msg("m21", "Newest"), msg("m20", "Shared")], total: 25, page: 1, pageSize: 20 })
          : ok({ items: [msg("m20", "Shared"), msg("m1", "Oldest")], total: 25, page: 2, pageSize: 20 }),
    });
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Load older messages" }));
    expect(await screen.findByText("Oldest")).toBeTruthy();
    expect(screen.getAllByText("Shared")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Load older messages" })).toBeNull();
  });
});

describe("a direct conversation", () => {
  const conversation = { peer: peer("p1", "Deepa Recruiter"), peerArchived: false, unread: 1, lastMessage: { senderId: "p1", senderName: "Deepa Recruiter", body: "Hi", createdAt: "2026-11-12T10:00:00.000Z" } };

  it("heads the thread with the person and hides names on each message", async () => {
    mocks.q = new URLSearchParams("with=p1");
    route({
      conversations: ok({ company: base.company, items: [conversation], total: 1, page: 1, pageSize: 20 }),
      messages: () => ok({ items: [msg("m1", "Hi")], total: 1, page: 1, pageSize: 20 }),
    });
    mocks.api.POST.mockResolvedValue(ok({ total: 0 }));
    renderView();
    expect(await screen.findByText("Recruiter · only the two of you can read this.")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Deepa Recruiter" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Remove message from/ })).toBeNull();
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalledWith("/chat/read", { body: { messageId: "m1", peerId: "p1" } }));
    expect(mocks.api.GET).toHaveBeenCalledWith("/chat/messages", { params: { query: { peerId: "p1", page: 1, pageSize: 20 } } });
  });

  it("goes back to the list on a phone", async () => {
    mocks.q = new URLSearchParams("with=p1");
    route({ conversations: ok({ company: base.company, items: [conversation], total: 1, page: 1, pageSize: 20 }) });
    renderView();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Back to conversations" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ with: null });
  });

  it("reads a person with no messages yet by id and invites the first message", async () => {
    mocks.q = new URLSearchParams("with=p9");
    route({ peerLookup: ok(peer("p9", "Deepa New", "MANAGER")) });
    renderView();
    expect(await screen.findByText("Manager · only the two of you can read this.")).toBeTruthy();
    expect(screen.getByText("Start the conversation with Deepa New.")).toBeTruthy();
    expect(mocks.api.GET).toHaveBeenCalledWith("/employees/{id}", { params: { path: { id: "p9" } } });
  });

  it("shows Loading as the title while the person is unknown", async () => {
    mocks.q = new URLSearchParams("with=p9");
    route({});
    renderView();
    expect(await screen.findByRole("region", { name: "Loading…" })).toBeTruthy();
  });

  it("lets you read but not reply to an archived person", async () => {
    mocks.q = new URLSearchParams("with=p1");
    route({ conversations: ok({ company: base.company, items: [{ ...conversation, peerArchived: true, unread: 0 }], total: 1, page: 1, pageSize: 20 }) });
    renderView();
    expect(await screen.findByText(/is archived. You can read this conversation but not reply./)).toBeTruthy();
    expect(screen.queryByLabelText("Message to Deepa Recruiter")).toBeNull();
  });
});

describe("message composer", () => {
  it("sends on Enter with the exact body, clears the box and refreshes", async () => {
    mocks.api.POST.mockResolvedValue(ok({}));
    renderView();
    const user = userEvent.setup();
    const box = await screen.findByLabelText("Message to everyone");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    await user.type(box, "Hello team{Enter}");
    expect(mocks.api.POST).toHaveBeenCalledWith("/chat/messages", { body: { body: "Hello team", peerId: undefined } });
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(""));
  });

  it("keeps a new line on Shift+Enter and ignores a blank message", async () => {
    mocks.api.POST.mockResolvedValue(ok({}));
    renderView();
    const user = userEvent.setup();
    const box = await screen.findByLabelText("Message to everyone");
    await user.type(box, "   {Enter}");
    expect(mocks.api.POST).not.toHaveBeenCalled();
    await user.clear(box);
    await user.type(box, "one{Shift>}{Enter}{/Shift}two");
    expect((box as HTMLTextAreaElement).value).toBe("one\ntwo");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(mocks.api.POST).toHaveBeenCalledWith("/chat/messages", { body: { body: "one\ntwo", peerId: undefined } });
  });

  it("keeps the text and shows the API's sentence when sending is refused", async () => {
    mocks.api.POST.mockResolvedValue(fail(400, "Message is too long."));
    renderView();
    const user = userEvent.setup();
    const box = await screen.findByLabelText("Message to everyone");
    await user.type(box, "Hello");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Message is too long.")).toBeTruthy();
    expect((box as HTMLTextAreaElement).value).toBe("Hello");
  });

  it("counts characters near the limit", async () => {
    renderView();
    const box = await screen.findByLabelText("Message to everyone");
    expect(screen.queryByText(/\/ 2000/)).toBeNull();
    await userEvent.setup().click(box);
    await userEvent.setup().paste("a".repeat(1700));
    expect(screen.getByText("1700 / 2000")).toBeTruthy();
  });
});

describe("new message dialog", () => {
  it("lists colleagues except yourself with their role, and a pick opens that conversation", async () => {
    route({
      people: ok({ items: [peer("me", "Deepa Owner", "BOSS"), peer("p4", "Deepa Manager", "MANAGER")], total: 2, page: 1, pageSize: 9 }),
    });
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /New message/ }));
    const dialog = await screen.findByRole("dialog");
    const choice = await within(dialog).findByRole("button", { name: /Deepa Manager/ });
    expect(within(dialog).queryByText("Deepa Owner")).toBeNull();
    await user.click(choice);
    expect(mocks.setParams).toHaveBeenCalledWith({ with: "p4" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("searches by what was typed and says when no one matches", async () => {
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /New message/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("No one to message yet.")).toBeTruthy();
    await user.type(within(dialog).getByPlaceholderText("Search by name or email"), "zzz");
    expect(await within(dialog).findByText("No one matches.")).toBeTruthy();
    expect(mocks.api.GET).toHaveBeenCalledWith("/employees", { params: { query: { q: "zzz", pageSize: 9 } } });
  });

  it("tells the person to narrow a long list", async () => {
    route({ people: ok({ items: [peer("p4", "Deepa Manager", "MANAGER")], total: 30, page: 1, pageSize: 9 }) });
    renderView();
    await userEvent.setup().click(await screen.findByRole("button", { name: /New message/ }));
    expect(await screen.findByText("Search to narrow the list.")).toBeTruthy();
  });
});
