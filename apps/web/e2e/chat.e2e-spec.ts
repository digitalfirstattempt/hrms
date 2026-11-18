import { expect, test } from "@playwright/test";
import { API_URL } from "./env";
import { consoleErrors } from "./console";
import { signInAs, signInAsNewPerson } from "./users";

// T-812: two people write in the company channel and to each other, each sees it within a poll (5 s), unread
// clears on open, a third person sees the channel but never their direct messages, and the Owner removes a message.
test("two people chat in the channel and directly; a third sees only the channel; the Owner removes a message", async ({ browser }) => {
  // Four people and several 5 s polls: more than the default 30 s.
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  const channelText = `Deepa channel note ${run}`;
  const directText = `Deepa private note ${run}`;
  const replyText = `Deepa private reply ${run}`;

  const anna = await (await browser.newContext()).newPage();
  const ben = await (await browser.newContext()).newPage();
  const cara = await (await browser.newContext()).newPage();
  const errors = consoleErrors(anna);
  const annaPerson = await signInAsNewPerson(anna, "MANAGER");
  const benPerson = await signInAsNewPerson(ben, "MANAGER");
  await signInAsNewPerson(cara, "MANAGER");

  // Anna writes to everyone; Ben, on the page already, sees it within one poll.
  await ben.goto("/chat");
  await expect(ben.getByRole("heading", { name: "Company chat" })).toBeVisible();
  await anna.goto("/chat");
  // Retried: text typed before the page hydrates (or before a dev-server refresh remounts it) is dropped and Send stays
  // disabled. Typing and sending again only while the message is not in the list yet, so it is sent once.
  const annaMessages = anna.getByRole("list", { name: "Messages" });
  await expect(async () => {
    if ((await annaMessages.getByText(channelText).count()) === 0) {
      await anna.getByLabel("Message to everyone").fill(channelText);
      await anna.getByRole("button", { name: "Send" }).click({ timeout: 1_000 });
    }
    await expect(annaMessages.getByText(channelText)).toBeVisible({ timeout: 3_000 });
  }).toPass();
  await expect(ben.getByRole("list", { name: "Messages" }).getByText(channelText)).toBeVisible({ timeout: 20_000 });

  // Ben writes to Anna directly, picking her by name.
  await ben.getByRole("button", { name: "New message" }).click();
  await ben.getByPlaceholder("Search by name or email").fill(annaPerson.name);
  await ben.getByRole("button", { name: new RegExp(`^${annaPerson.name}`) }).click();
  await expect(ben.getByRole("heading", { name: annaPerson.name })).toBeVisible();
  await ben.getByLabel(`Message to ${annaPerson.name}`).fill(directText);
  await ben.getByRole("button", { name: "Send" }).click();
  await expect(ben.getByRole("list", { name: "Messages" }).getByText(directText)).toBeVisible();

  // Anna, still looking at the channel, gets the conversation with one unread message, then reads it.
  const row = anna.getByRole("list", { name: "Conversations" }).getByRole("button", { name: new RegExp(benPerson.name) });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row.getByLabel("1 unread")).toBeVisible();
  await row.click();
  await expect(anna.getByRole("list", { name: "Messages" }).getByText(directText)).toBeVisible();
  await expect(row.getByLabel("1 unread")).toHaveCount(0, { timeout: 20_000 });

  // Anna answers; Ben sees it within a poll.
  await anna.getByLabel(`Message to ${benPerson.name}`).fill(replyText);
  await anna.getByRole("button", { name: "Send" }).click();
  await expect(ben.getByRole("list", { name: "Messages" }).getByText(replyText)).toBeVisible({ timeout: 20_000 });

  // A third person reads the channel and has no conversation with either of them; the API shows them none of it.
  await cara.goto("/chat");
  await expect(cara.getByRole("list", { name: "Messages" }).getByText(channelText)).toBeVisible();
  await expect(cara.getByRole("list", { name: "Conversations" }).getByRole("button")).toHaveCount(1);
  await expect(cara.getByText(directText)).toHaveCount(0);
  const me = (await (await cara.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  expect(me.id).not.toBe("");
  const people = (await (await cara.request.get(`${API_URL}/employees`, { params: { q: annaPerson.name } })).json()) as { items: { id: string }[] };
  const annaId = people.items[0]?.id;
  expect(annaId).toBeTruthy();
  const theirs = (await (await cara.request.get(`${API_URL}/chat/messages`, { params: { peerId: annaId } })).json()) as { total: number };
  expect(theirs.total).toBe(0);

  // The Owner removes the channel message; it leaves everyone's channel, and the Owner never saw the direct ones.
  const owner = await (await browser.newContext()).newPage();
  await signInAs(owner, "BOSS");
  await owner.goto("/chat");
  await expect(owner.getByText(directText)).toHaveCount(0);
  await owner.getByRole("button", { name: `Remove message from ${annaPerson.name}` }).first().click();
  await owner.getByRole("button", { name: "Remove message" }).click();
  await expect(owner.getByText("Message removed.")).toBeVisible();
  await expect(ben.getByText(channelText)).toHaveCount(0, { timeout: 20_000 });

  expect(errors).toEqual([]);
});
