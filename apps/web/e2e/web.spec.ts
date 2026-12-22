import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const signIn = async (page: Page, email = "leila@example.com") => {
  await page.goto("/en/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("relay-demo-only");
  await page.getByRole("main").getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Your account" })).toBeVisible();
};

const join = async (page: Page, name: string) => {
  await page.goto("/en/sign-up");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email").fill(`member-${crypto.randomUUID()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("a-long-test-password");
  await page.getByLabel("I am 18 or older").check();
  await page.getByRole("main").getByRole("button", { name: "Join Relay" }).click();
  await expect(page.getByText("Nothing here yet.")).toBeVisible();
};

const expectAccessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
};

const expectNoSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test("a member publishes a post for members only, and deletes it", async ({ page, browser }) => {
  await signIn(page);
  const title = `Test post ${Date.now()}`;
  await page.getByText("Share something").click();
  await page.getByLabel("Title (optional)").fill(title);
  await page.getByLabel("Text").fill("Body");
  await page.getByLabel("Who can see it?").selectOption("members");
  await page.getByRole("button", { name: "Publish" }).click();
  await page.getByRole("link", { name: title }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();

  const guest = await (await browser.newContext()).newPage();
  expect((await guest.goto(page.url()))?.status()).toBe(404);
  await guest.context().close();

  page.on("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page).toHaveURL(/\/en$/);
  await expect(page.getByRole("link", { name: title })).toHaveCount(0);
});

test("profile fields stay hidden from guests", async ({ page, request }) => {
  const html = await (await request.get("/en/in/leila-nasser")).text();
  expect(html).toContain("Revenue operations accountant");
  expect(html).not.toContain("Dubai");
  expect(html).not.toContain("leila@example.com");

  await signIn(page);
  await page.getByRole("link", { name: "Me", exact: true }).click();
  await expect(page.getByText("Dubai")).toBeVisible();
  await page.getByRole("link", { name: "View as guest" }).click();
  await expect(page.getByText("This is what people who are not signed in see.")).toBeVisible();
  await expect(page.getByText("Dubai")).toHaveCount(0);
});

test("a member edits their profile", async ({ page }) => {
  await signIn(page, "priya@example.com");
  await page.goto("/en/me/edit");
  await page.getByLabel("Location", { exact: true }).fill("Chennai, India");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/en\/in\/priya-raman$/);
  await expect(page.getByText("Chennai, India")).toBeVisible();
});

test("a new member joins, follows someone and sees their posts", async ({ page }) => {
  await join(page, "Test Joiner");
  await page.goto("/en/in/noor-aziz");
  await page.getByRole("button", { name: "Follow", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unfollow" })).toBeVisible();
  await page.goto("/en");
  await expect(page.getByRole("link", { name: /reconcile a refund/ })).toBeVisible();
});

test("a member adds, hides and removes a job on their profile", async ({ page, browser }) => {
  await join(page, "Test Career");
  await page.getByRole("link", { name: "Me", exact: true }).click();
  const work = page.locator("section").filter({ has: page.getByRole("heading", { name: "Experience", exact: true }) });
  await page.getByText("Add experience").click();
  await work.getByLabel("Job title").fill("Site engineer");
  await work.getByLabel("Company or organisation").fill("Bridge Works");
  await work.getByLabel("Start month").fill("2021-04");
  await work.getByLabel("End month (optional)").fill("2020-01");
  await work.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("The end month must not be before the start month.")).toBeVisible();
  await work.getByLabel("End month (optional)").fill("");
  await work.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Site engineer" })).toBeVisible();
  await expect(page.getByText("Apr 2021 – Present")).toBeVisible();
  await expectAccessible(page);

  const guest = await (await browser.newContext()).newPage();
  await guest.goto(page.url());
  await expect(guest.getByRole("heading", { name: "Site engineer" })).toBeVisible();
  await page.getByText("Edit Site engineer").click();
  await work.getByLabel("Who can see it?").first().selectOption("only_me");
  await work.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Who can see: Only me")).toBeVisible();
  await guest.reload();
  await expect(guest.getByRole("heading", { name: "Site engineer" })).toHaveCount(0);
  await guest.context().close();

  page.on("dialog", (d) => d.accept());
  await work.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("heading", { name: "Site engineer" })).toHaveCount(0);
});

test("a member changes their password from the account menu", async ({ page }) => {
  await join(page, "Test Settings");
  const menu = page.getByRole("button", { name: "Your account" });
  await menu.click();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(page.getByRole("link", { name: "Settings" })).toBeHidden();
  await menu.click();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("Current password").fill("not-my-password");
  await page.getByLabel("New password").fill("another-long-password");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("The current password is not right.")).toBeVisible();
  await page.getByLabel("Current password").fill("a-long-test-password");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Your password was changed.")).toBeVisible();
  await page.reload();
  await menu.click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
});

test("people and jobs can be found without an account", async ({ page }) => {
  await page.goto("/en/search?q=reconciliation");
  await expect(page.getByRole("link", { name: "Leila Nasser" })).toBeVisible();
  await page.goto("/en/jobs");
  await page.getByLabel("Job, skill or company").fill("accountant harbour");
  await page.getByLabel("Workplace").selectOption("hybrid");
  await page.getByRole("search").getByRole("button", { name: "Search" }).click();
  await expect(page.getByRole("link", { name: "Junior accountant" })).toBeVisible();
  await page.getByLabel("Workplace").selectOption("remote");
  await page.getByRole("search").getByRole("button", { name: "Search" }).click();
  await expect(page.getByText("No open jobs match.")).toBeVisible();
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(page.getByRole("link", { name: "Junior accountant" })).toBeVisible();
});

test("a question gets a reply, and the asker selects it", async ({ page, browser }) => {
  await signIn(page);
  await page.goto("/en/networks/accounting");
  await page.getByRole("button", { name: /^(Join|Leave)$/ }).waitFor();
  if (await page.getByRole("button", { name: "Join" }).isVisible())
    await page.getByRole("button", { name: "Join" }).click();
  const title = `Test question ${Date.now()}`;
  await page.getByText("Share something").click();
  await page.getByLabel("What is it?").selectOption("question");
  await page.getByLabel("Title (optional)").fill(title);
  await page.getByLabel("Text").fill("How is this done?");
  await page.getByRole("button", { name: "Publish" }).click();
  await page.getByRole("link", { name: title }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();

  const helper = await (await browser.newContext()).newPage();
  await signIn(helper, "noor@example.com");
  await helper.goto(page.url());
  await helper.getByLabel("Your reply").fill("Match each payout line first.");
  await helper.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(helper.getByText("Match each payout line first.")).toBeVisible();
  await helper.getByRole("button", { name: "Helpful (0)" }).click();
  await expect(helper.getByRole("button", { name: "Helpful (1)" })).toHaveAttribute("aria-pressed", "true");
  await expect(helper.getByRole("button", { name: "Select this answer" })).toHaveCount(0);

  await page.reload();
  await page.getByRole("button", { name: "Select this answer" }).click();
  await expect(page.getByText("Selected by the asker")).toBeVisible();
  await expectAccessible(page);
  await helper.context().close();

  await page.goto(`/en/search?q=${encodeURIComponent(title)}`);
  await expect(page.getByRole("link", { name: title })).toBeVisible();
});

test("a member applies for a job once", async ({ page }) => {
  await page.goto("/en/jobs");
  await page.getByRole("link", { name: "Junior accountant" }).click();
  await expect(page.getByText("Verified employer")).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in to apply" })).toBeVisible();
  const job = page.url();

  await join(page, "Test Applicant");
  await page.goto(job);
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("Your application was sent.")).toBeVisible();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("You have already applied for this job.")).toBeVisible();
});

test("a new company's first job waits for review", async ({ page }) => {
  await signIn(page, "noor@example.com");
  await page.goto("/en/me/companies");
  const slug = `test-${Date.now()}`;
  await page.getByLabel("Company name").fill("Test Company");
  await page.getByLabel("Page address").fill(slug);
  await page.getByRole("button", { name: "Create a company page" }).click();
  await page.getByRole("link", { name: "Post a job" }).click();
  await page.getByLabel("Job title").fill("Bookkeeper");
  await page.getByLabel("Description").fill("Keep the books in order for a small shop.");
  await page.getByLabel("Location").fill("Sharjah");
  await page.getByLabel("Lowest pay").fill("5000");
  await page.getByLabel("Highest pay").fill("4000");
  await page.getByLabel("Currency code").fill("aed");
  await page.getByRole("button", { name: "Post a job" }).click();
  await expect(page.getByText("The highest pay must be at least the lowest pay.")).toBeVisible();
  await page.getByLabel("Highest pay").fill("6000");
  await page.getByRole("button", { name: "Post a job" }).click();
  await expect(page.getByRole("link", { name: "Bookkeeper" })).toBeVisible();
  await expect(page.getByText("In review")).toBeVisible();
  await expectAccessible(page);
});

test("a message waits for consent, then arrives live", async ({ page, browser }) => {
  const other = await (await browser.newContext()).newPage();
  const name = `Test Receiver ${Date.now()}`;
  await join(other, name);
  await other.getByRole("link", { name: "Me", exact: true }).click();
  await expect(other.getByRole("heading", { level: 1, name })).toBeVisible();
  await join(page, "Test Writer");
  await page.goto(other.url());

  await page.getByRole("link", { name: "Message", exact: true }).click();
  await page.getByLabel("Your message").fill("Hello, may I ask about your work?");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByRole("link", { name: /Waiting for an answer/ }).click();
  await expect(page.getByText("They have not accepted your request yet.")).toBeVisible();

  await other.reload();
  await other.getByRole("link", { name: "Notifications (1)" }).click();
  await expectAccessible(other);
  await other.getByRole("link", { name: "wants to talk with you" }).click();
  await expect(other.getByText("Hello, may I ask about your work?")).toBeVisible();
  await expect(other.getByLabel("Your message")).toHaveCount(0);
  await other.getByRole("button", { name: "Accept" }).click();
  await other.getByLabel("Your message").fill("Yes, of course.");
  await other.getByRole("button", { name: "Send" }).click();
  // Arrives without a reload.
  await expect(page.getByText("Yes, of course.")).toBeVisible();
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
  await other.context().close();
});

test("two members connect, and a block ends it", async ({ page, browser }) => {
  const other = await (await browser.newContext()).newPage();
  await join(other, `Test Contact ${Date.now()}`);
  await other.getByRole("link", { name: "Me", exact: true }).click();
  await expect(other.getByRole("link", { name: "Edit profile" })).toBeVisible();
  await join(page, "Test Connector");
  await page.goto(other.url());
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("button", { name: "Cancel request" })).toBeVisible();

  await other.goto("/en/connections");
  await expectAccessible(other);
  await other.getByRole("button", { name: "Accept" }).click();
  await expect(other.getByRole("heading", { name: "Connections (1)" })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("button", { name: "Remove connection" })).toBeVisible();
  page.on("dialog", (d) => d.accept());
  await page.getByText("More", { exact: true }).click();
  await page.getByRole("button", { name: "Block" }).click();
  await expect(page).toHaveURL(/\/en$/);
  expect((await page.goto("/en/connections"))?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Blocked people" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Connections (0)" })).toBeVisible();
  await other.context().close();
});

test("an applicant shares a work sample, and only the reviewer opens it", async ({ page, browser }) => {
  await join(page, "Test Designer");
  await page.goto("/en/jobs");
  await page.getByRole("link", { name: "Junior accountant" }).click();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("Your application was sent.")).toBeVisible();
  const job = page.url();

  await page.goto("/en/me/work-samples");
  const title = `Sample ${Date.now()}`;
  await page.getByLabel("Title").fill(title);
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("link", { name: title }).click();
  await page
    .getByLabel("File")
    .setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf") });
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.getByText("That file cannot be used.")).toBeVisible();
  await page
    .getByLabel("File")
    .setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 test") });
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.getByRole("heading", { name: "Version 1" })).toBeVisible();
  await page.getByText("Share", { exact: true }).first().click();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByText("Not opened yet.")).toBeVisible();
  await expectAccessible(page);

  const staff = await (await browser.newContext()).newPage();
  await signIn(staff, "priya@example.com");
  await staff.goto(`${job}/applicants`);
  await staff.getByRole("button", { name: /reviewer/ }).waitFor();
  const become = staff.getByRole("button", { name: "Make reviewer" });
  if (await become.isVisible()) await become.click();
  await expect(staff.getByRole("button", { name: "Remove reviewer" })).toBeVisible();
  await staff.getByRole("link", { name: "Test Designer" }).last().click();
  await expectAccessible(staff);
  const download = staff.waitForEvent("download");
  await staff.getByRole("link", { name: title }).click();
  expect((await download).suggestedFilename()).toBe("work-sample-v1.pdf");
  await staff.getByRole("combobox", { name: "Stage" }).selectOption("interview");
  await staff.getByLabel("Show this stage to the applicant").check();
  await staff.getByRole("button", { name: "Save" }).click();
  await expect(staff.getByText("The applicant sees: Interview")).toBeVisible();
  await staff.context().close();

  await page.reload();
  await expect(page.getByText("Opened by Priya Raman")).toBeVisible();
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByText(/^Stopped/)).toBeVisible();
  await page.goto("/en/me/applications");
  await expect(page.getByText("Interview")).toBeVisible();
});

test("a reported post is removed, and its author can appeal", async ({ page, browser }) => {
  const author = await (await browser.newContext()).newPage();
  await join(author, "Test Author");
  const title = `Test report ${Date.now()}`;
  await author.getByText("Share something").click();
  await author.getByLabel("Title (optional)").fill(title);
  await author.getByLabel("Text").fill("Pay me first");
  await author.getByRole("button", { name: "Publish" }).click();
  await author.getByRole("link", { name: title }).click();
  await expect(author.getByRole("heading", { level: 1, name: title })).toBeVisible();

  const reader = await (await browser.newContext()).newPage();
  await signIn(reader, "noor@example.com");
  expect((await reader.goto("/en/moderation"))?.status()).toBe(404);
  await reader.goto(author.url());
  await reader.getByText("Report", { exact: true }).click();
  await reader.getByLabel("What is wrong?").selectOption("scam");
  await reader.getByRole("button", { name: "Send report" }).click();
  await expect(reader.getByText("Your report was received.")).toBeVisible();
  await reader.context().close();

  await signIn(page);
  await page.goto("/en/moderation");
  await expectAccessible(page);
  const item = page.getByRole("article").filter({ hasText: title });
  await item.getByLabel("Decision").selectOption("remove");
  await item.getByLabel("Reason").fill("Asks for money");
  await item.getByRole("button", { name: "Save decision" }).click();
  await expect(item).toHaveCount(0);

  expect((await author.reload())?.status()).toBe(404);
  await author.goto("/en/notifications");
  await author.getByRole("link", { name: "There is a decision about your content or account" }).click();
  await expect(author.getByText("Asks for money")).toBeVisible();
  await expectAccessible(author);
  await author.getByLabel("Why this should change").fill("It was a joke between friends.");
  await author.getByRole("button", { name: "Send appeal" }).click();
  await expect(author.getByText("Your appeal is waiting for a decision.")).toBeVisible();
  await author.context().close();
});

test("a wrong password is explained in the page language", async ({ page }) => {
  await page.goto("/ar/sign-in");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.getByLabel("البريد الإلكتروني").fill("nobody@example.com");
  await page.getByLabel("كلمة المرور").fill("wrong-password");
  await page.getByRole("main").getByRole("button", { name: "تسجيل الدخول" }).click();
  await expect(page.getByText("البريد الإلكتروني أو كلمة المرور غير صحيحة.")).toBeVisible();
});

test("the language and theme choices are remembered", async ({ page }) => {
  await page.goto("/en");
  await page.getByRole("button", { name: "Switch between light and dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("link", { name: "العربية" }).click();
  await expect(page).toHaveURL(/\/ar$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/ar$/);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("keyboard users can skip to the content", async ({ page }) => {
  await page.goto("/en");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#content")).toBeFocused();
});

for (const scheme of ["light", "dark"] as const) {
  test(`pages are accessible and fit a 320 pixel screen (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 320, height: 700 });
    const visit = async (path: string) => {
      await page.goto(path);
      await expectAccessible(page);
      await expectNoSidewaysScroll(page);
    };
    for (const path of ["/en", "/ar", "/en/sign-up", "/en/in/noor-aziz", "/en/search?q=accountant", "/ar/search"])
      await visit(path);
    await signIn(page);
    for (const path of [
      "/en",
      "/ar",
      "/en?tab=all",
      "/ar?tab=all",
      "/en/me/edit",
      "/ar/me/edit",
      "/en/me/settings",
      "/ar/me/settings",
      "/en/events",
      "/ar/events",
      "/en/messages",
      "/ar/messages",
      "/ar/messages/new?to=noor-aziz",
      "/ar/connections",
      "/en/notifications",
      "/ar/notifications",
      "/ar/in/noor-aziz",
      "/en/jobs",
      "/ar/jobs",
      "/en/networks",
      "/ar/networks",
      "/ar/networks/accounting",
      "/ar/company/harbour-books",
      "/ar/me/companies",
      "/ar/me/applications",
      "/ar/me/work-samples",
      "/ar/me/decisions",
      "/ar/me/age-check",
      "/ar/moderation",
      "/ar/in/leila-nasser",
    ])
      await visit(path);
  });
}
