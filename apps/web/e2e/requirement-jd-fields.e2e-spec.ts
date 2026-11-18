import { REQUIREMENT_GENDER_LABEL, REQUIREMENT_SALARY_BASIS_LABEL } from "@fa/shared";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { consoleErrors } from "./console";
import { API_URL, WRITE_HEADERS } from "./env";
import { approveClient } from "./requirements-fixture";
import { signInAs } from "./users";

// T-2080: the JD fields of the requirement form (T-1697: experience, salary range, qualification, age, gender,
// industry) with the salary basis and the show-client-name flag (T-2054, D-2150, D-2151) are saved as typed, read back
// on the requirement's sheet, and the flag can be turned off again by an edit.

/** Picks an option of a Select inside `scope` by its trigger's label. */
async function choose(page: Page, scope: Locator, label: string, option: string) {
  await scope.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** The value printed next to a label on the requirement's sheet. */
const detail = (sheet: Locator, label: string) => sheet.locator("dt", { hasText: new RegExp(`^${label}$`) }).locator("xpath=following-sibling::dd[1]");

type Saved = {
  id: string;
  experienceMinYears: number | null;
  experienceMaxYears: number | null;
  salaryMinPaise: number | null;
  salaryMaxPaise: number | null;
  salaryBasis: string;
  qualification: string | null;
  industry: string | null;
  ageMin: number | null;
  ageMax: number | null;
  gender: string;
  showClientName: boolean;
};

test("the requirement form saves the JD fields, the salary basis and the show-client-name flag", async ({ page }) => {
  const errors = consoleErrors(page);
  const run = Date.now().toString(36);
  await signInAs(page, "MANAGER");
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const clientName = `Deepa Textiles ${run}`;
  const created = await page.request.post(`${API_URL}/clients`, { data: { name: clientName, managerId: me.id }, headers: WRITE_HEADERS });
  expect(created.ok(), await created.text()).toBe(true);
  await approveClient(((await created.json()) as { id: string }).id);

  await page.goto("/requirements");
  const sheet = page.getByRole("dialog");
  // The click is retried: before the page hydrates it opens nothing.
  await expect(async () => {
    await page.getByRole("button", { name: "Add requirement" }).first().click();
    await expect(sheet).toBeVisible({ timeout: 1_000 });
  }).toPass();

  await sheet.getByRole("searchbox", { name: "Client", exact: true }).fill(clientName);
  await sheet.getByRole("button", { name: new RegExp(clientName) }).click();
  const title = `Telecaller ${run}`;
  await sheet.getByLabel("Job title").fill(title);
  await choose(page, sheet, "Show client name to vendors and on the website", "Yes");
  const jd = sheet.getByRole("group", { name: "Job details" });
  await jd.getByLabel("Experience from (years)").fill("1");
  await jd.getByLabel("Experience up to (years)").fill("4");
  await jd.getByLabel("Salary from (₹)").fill("300000");
  await jd.getByLabel("Salary up to (₹)").fill("450000");
  await choose(page, jd, "Salary basis", REQUIREMENT_SALARY_BASIS_LABEL.ANNUAL_CTC);
  await jd.getByLabel("Qualification").fill("Graduate");
  await jd.getByLabel("Industry").fill("Telecom");
  await jd.getByLabel("Age from").fill("21");
  await jd.getByLabel("Age up to").fill("35");
  await choose(page, jd, "Gender", REQUIREMENT_GENDER_LABEL.FEMALE);
  await sheet.getByRole("button", { name: "Add requirement" }).click();

  // The new requirement opens on its sheet with every field read back.
  await expect(sheet.getByText(title).first()).toBeVisible();
  await expect(detail(sheet, "Experience")).toHaveText("1 to 4 years");
  await expect(detail(sheet, "Salary")).toHaveText(`₹3,00,000 to ₹4,50,000 (${REQUIREMENT_SALARY_BASIS_LABEL.ANNUAL_CTC})`);
  await expect(detail(sheet, "Qualification")).toHaveText("Graduate");
  await expect(detail(sheet, "Age")).toHaveText("21 to 35 years");
  await expect(detail(sheet, "Gender")).toHaveText(REQUIREMENT_GENDER_LABEL.FEMALE);
  await expect(detail(sheet, "Industry")).toHaveText("Telecom");
  await expect(detail(sheet, "Client name")).toHaveText("Shown to vendors and on the website");

  // The API holds the amounts in paise, as typed: no conversion between bases.
  const found = (await (await page.request.get(`${API_URL}/requirements`, { params: { q: title } })).json()) as { items: Saved[] };
  expect(found.items).toHaveLength(1);
  const saved = found.items[0]!;
  expect(saved).toMatchObject({
    experienceMinYears: 1,
    experienceMaxYears: 4,
    salaryMinPaise: 30_000_000,
    salaryMaxPaise: 45_000_000,
    salaryBasis: "ANNUAL_CTC",
    qualification: "Graduate",
    industry: "Telecom",
    ageMin: 21,
    ageMax: 35,
    gender: "FEMALE",
    showClientName: true,
  });

  // An edit hides the client again.
  await sheet.getByRole("button", { name: "Edit" }).click();
  await expect(sheet.getByRole("heading", { name: "Edit requirement" })).toBeVisible();
  await choose(page, sheet, "Show client name to vendors and on the website", "No");
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await expect(detail(sheet, "Client name")).toHaveText("Hidden from vendors and the website");
  await expect(detail(sheet, "Salary")).toHaveText(`₹3,00,000 to ₹4,50,000 (${REQUIREMENT_SALARY_BASIS_LABEL.ANNUAL_CTC})`);
  const after = (await (await page.request.get(`${API_URL}/requirements/${saved.id}`)).json()) as Saved;
  expect(after.showClientName).toBe(false);
  expect(errors).toEqual([]);
});
