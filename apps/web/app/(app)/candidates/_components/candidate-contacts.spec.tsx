// @vitest-environment jsdom
import { CONTACT_CHANNEL_LABEL, CONTACT_OUTCOME_LABEL } from "@fa/shared";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateContacts } from "./candidate-contacts";

const queries = vi.hoisted(() => ({ useCandidateContacts: vi.fn(), useLogCandidateContact: vi.fn(), useReverseCandidateContact: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("sonner", () => ({ toast }));

const contact = (over: Record<string, unknown> = {}) => ({
  id: "k1",
  channel: "CALL",
  outcome: "INTERESTED",
  note: null,
  createdAt: "2026-11-06T10:00:00.000Z",
  reversedAt: null,
  contactedBy: { id: "me", name: "Deepa Me" },
  ...over,
});

const result = (items: unknown[], over: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 10, canContact: true, blockedReason: null, ...over },
  isPending: false,
  error: null,
});

const log = { mutate: vi.fn(), isPending: false, error: null as unknown };
const reverse = { mutate: vi.fn(), isPending: false, error: null as unknown };

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  log.isPending = false;
  log.error = null;
  reverse.isPending = false;
  reverse.error = null;
  session.useCurrentUser.mockReturnValue({ id: "me", role: "RECRUITER" });
  queries.useLogCandidateContact.mockReturnValue(log);
  queries.useReverseCandidateContact.mockReturnValue(reverse);
  queries.useCandidateContacts.mockReturnValue(result([]));
});
afterEach(cleanup);

const choose = async (user: ReturnType<typeof userEvent.setup>, combo: RegExp, option: string) => {
  await user.click(screen.getByRole("combobox", { name: combo }));
  await user.click(await screen.findByRole("option", { name: option }));
};

describe("CandidateContacts list", () => {
  it("shows the API's sentence when the log cannot load", () => {
    queries.useCandidateContacts.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["No access."]) });
    render(<CandidateContacts candidateId="c1" canAdd />);
    expect(screen.getByText("No access.")).toBeTruthy();
  });

  it("shows a placeholder while loading", () => {
    queries.useCandidateContacts.mockReturnValue({ data: undefined, isPending: true, error: null });
    const { container } = render(<CandidateContacts candidateId="c1" canAdd />);
    expect(container.querySelector("[data-slot=skeleton]")).toBeTruthy();
  });

  it("says nobody has contacted them yet", () => {
    render(<CandidateContacts candidateId="c1" canAdd />);
    expect(screen.getByText("Not contacted yet.")).toBeTruthy();
  });

  it("lists channel, outcome, note and who, with You for your own and Reversed for a reversed one", () => {
    queries.useCandidateContacts.mockReturnValue(
      result([
        contact({ note: "Call back Monday." }),
        contact({ id: "k2", channel: "EMAIL", outcome: "NO_RESPONSE", contactedBy: { id: "u2", name: "Deepa Other" }, reversedAt: "2026-11-07T10:00:00.000Z" }),
      ]),
    );
    render(<CandidateContacts candidateId="c1" canAdd />);
    expect(screen.getByText(`${CONTACT_CHANNEL_LABEL.CALL} · ${CONTACT_OUTCOME_LABEL.INTERESTED}`)).toBeTruthy();
    expect(screen.getByText("Call back Monday.")).toBeTruthy();
    expect(screen.getByText(/^You · /)).toBeTruthy();
    expect(screen.getByText(/^Deepa Other · .* · Reversed /)).toBeTruthy();
  });

  it("pages through a long log", async () => {
    const user = userEvent.setup();
    queries.useCandidateContacts.mockReturnValue(result([contact()], { total: 25 }));
    render(<CandidateContacts candidateId="c1" canAdd />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(queries.useCandidateContacts).toHaveBeenLastCalledWith("c1", 2);
  });

  it("shows the blocked reason and no form when the API says they cannot be contacted", () => {
    queries.useCandidateContacts.mockReturnValue(result([], { canContact: false, blockedReason: "Do not contact since 1 Nov." }));
    render(<CandidateContacts candidateId="c1" canAdd />);
    expect(screen.getByText("Do not contact since 1 Nov.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Log contact" })).toBeNull();
  });

  it("shows no form for an archived candidate", () => {
    render(<CandidateContacts candidateId="c1" canAdd={false} />);
    expect(screen.queryByRole("button", { name: "Log contact" })).toBeNull();
  });
});

describe("CandidateContacts log", () => {
  it("keeps Log contact off until both choices are made, then sends them with the note", async () => {
    const user = userEvent.setup();
    const onLogged = vi.fn();
    render(<CandidateContacts candidateId="c1" canAdd onLogged={onLogged} />);
    const submit = screen.getByRole("button", { name: "Log contact" });
    expect(submit).toHaveProperty("disabled", true);
    await choose(user, /How you reached them/, CONTACT_CHANNEL_LABEL.WHATSAPP);
    expect(submit).toHaveProperty("disabled", true);
    await choose(user, /What came of it/, CONTACT_OUTCOME_LABEL.CALL_BACK_LATER);
    await user.type(screen.getByLabelText("Note"), "After Diwali");
    await user.click(submit);
    const [body, opts] = log.mutate.mock.calls[0];
    expect(body).toEqual({ id: "c1", channel: "WHATSAPP", outcome: "CALL_BACK_LATER", note: "After Diwali" });
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Contact logged.");
    expect(onLogged).toHaveBeenCalled();
    expect(screen.getByRole("combobox", { name: /How you reached them/ }).textContent).toBe("Choose");
  });

  it("works without an onLogged callback", async () => {
    const user = userEvent.setup();
    render(<CandidateContacts candidateId="c1" canAdd />);
    await choose(user, /How you reached them/, CONTACT_CHANNEL_LABEL.CALL);
    await choose(user, /What came of it/, CONTACT_OUTCOME_LABEL.INTERESTED);
    await user.click(screen.getByRole("button", { name: "Log contact" }));
    act(() => log.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Contact logged.");
  });

  it("asks for a confirmation before marking do not contact, and sends only after it", async () => {
    const user = userEvent.setup();
    render(<CandidateContacts candidateId="c1" canAdd />);
    await choose(user, /How you reached them/, CONTACT_CHANNEL_LABEL.CALL);
    await choose(user, /What came of it/, CONTACT_OUTCOME_LABEL.DO_NOT_CONTACT);
    expect(screen.getByText(/Only the Owner can reverse it\./)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Log contact" }));
    expect(log.mutate).not.toHaveBeenCalled();
    expect(screen.getByText("Mark this candidate do not contact?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Mark do not contact" }));
    expect(log.mutate.mock.calls[0][0]).toMatchObject({ outcome: "DO_NOT_CONTACT", note: "" });
    act(() => log.mutate.mock.calls[0][1].onError(new ApiError(409, ["Already marked."])));
    expect(screen.queryByText("Mark this candidate do not contact?")).toBeNull();
  });

  it("Cancel leaves the do-not-contact confirm without sending", async () => {
    const user = userEvent.setup();
    render(<CandidateContacts candidateId="c1" canAdd />);
    await choose(user, /How you reached them/, CONTACT_CHANNEL_LABEL.SMS);
    await choose(user, /What came of it/, CONTACT_OUTCOME_LABEL.DO_NOT_CONTACT);
    await user.click(screen.getByRole("button", { name: "Log contact" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(log.mutate).not.toHaveBeenCalled();
  });

  it("shows the API's refusal (inside the cool-down) and a busy label", () => {
    log.error = new ApiError(409, ["Contacted 2 days ago. Try again after 7 days."]);
    log.isPending = true;
    render(<CandidateContacts candidateId="c1" canAdd />);
    expect(screen.getByText("Contacted 2 days ago. Try again after 7 days.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Logging…" })).toHaveProperty("disabled", true);
  });
});

describe("CandidateContacts reverse do not contact", () => {
  const dnc = (over: Record<string, unknown> = {}) => contact({ id: "k9", outcome: "DO_NOT_CONTACT", ...over });

  it("is offered to the Owner on a standing do-not-contact only", () => {
    session.useCurrentUser.mockReturnValue({ id: "me", role: "BOSS" });
    queries.useCandidateContacts.mockReturnValue(result([dnc(), dnc({ id: "k8", reversedAt: "2026-11-07T10:00:00.000Z" }), contact({ id: "k7" })]));
    render(<CandidateContacts candidateId="c1" canAdd />);
    expect(screen.getAllByRole("button", { name: "Reverse do not contact" })).toHaveLength(1);
  });

  it("is not offered to a Manager", () => {
    session.useCurrentUser.mockReturnValue({ id: "me", role: "MANAGER" });
    queries.useCandidateContacts.mockReturnValue(result([dnc()]));
    render(<CandidateContacts candidateId="c1" canAdd />);
    expect(screen.queryByRole("button", { name: "Reverse do not contact" })).toBeNull();
  });

  const openDialog = async () => {
    session.useCurrentUser.mockReturnValue({ id: "me", role: "BOSS" });
    queries.useCandidateContacts.mockReturnValue(result([dnc()]));
    const user = userEvent.setup();
    render(<CandidateContacts candidateId="c1" canAdd />);
    await user.click(screen.getByRole("button", { name: "Reverse do not contact" }));
    return user;
  };

  it("needs a reason, then sends it with the contact id and toasts", async () => {
    const user = await openDialog();
    const submit = screen.getByRole("button", { name: "Reverse" });
    expect(submit).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText(/Reason/), "   ");
    expect(submit).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText(/Reason/), "Asked us to call");
    await user.click(submit);
    const [body, opts] = reverse.mutate.mock.calls[0];
    expect(body).toEqual({ id: "c1", contactId: "k9", reason: "   Asked us to call" });
    await act(async () => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Do not contact reversed.");
    expect(screen.queryByText("Reverse do not contact?")).toBeNull();
  });

  it("shows the API's refusal and a busy label", async () => {
    reverse.error = new ApiError(409, ["Already reversed."]);
    reverse.isPending = true;
    await openDialog();
    expect(screen.getByText("Already reversed.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reversing…" })).toHaveProperty("disabled", true);
  });

  it("Close dismisses it without reversing", async () => {
    const user = await openDialog();
    await user.click(screen.getAllByRole("button", { name: "Close" }).at(-1) as HTMLElement);
    expect(reverse.mutate).not.toHaveBeenCalled();
    expect(screen.queryByText("Reverse do not contact?")).toBeNull();
  });
});
