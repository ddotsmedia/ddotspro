import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const signIn = async (page: Page, email = "leila@example.com") => {
  await page.goto("/en/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("relay-demo-only");
  await page.getByRole("main").getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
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
  await page.goto("/en/sign-up");
  await page.getByLabel("Full name").fill("Test Joiner");
  await page.getByLabel("Email").fill(`joiner-${Date.now()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("a-long-test-password");
  await page.getByLabel("I am 18 or older").check();
  await page.getByRole("main").getByRole("button", { name: "Join Relay" }).click();
  await expect(page.getByText("Nothing here yet.")).toBeVisible();
  await page.goto("/en/in/noor-aziz");
  await page.getByRole("button", { name: "Follow", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unfollow" })).toBeVisible();
  await page.goto("/en");
  await expect(page.getByRole("link", { name: /reconcile a refund/ })).toBeVisible();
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
    for (const path of ["/en", "/ar", "/en/sign-up", "/en/in/noor-aziz"]) await visit(path);
    await signIn(page);
    for (const path of ["/en", "/ar", "/en?tab=all", "/ar?tab=all", "/en/me/edit", "/ar/me/edit", "/en/jobs"])
      await visit(path);
  });
}
