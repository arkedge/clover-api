import { expect, type Locator, test as base } from "@playwright/test";

// ブラウザの例外と console.error (hydration の不一致を含む) があれば、その test を落とす。
const test = base.extend<{ browserErrors: string[] }>({
  browserErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (err) => errors.push(err.message));
      page.on("console", (message) => {
        if (message.type() === "error") {
          errors.push(message.text());
        }
      });
      await use(errors);
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

test("healthcheck が OK を返す", async ({ request }) => {
  const response = await request.get("/healthcheck");
  expect(response.status()).toBe(200);
  expect(await response.text()).toBe("OK");
});

test("ホームから衛星のページへ移り、統計の表を並べ替えられる", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Clover UI - ArkEdge Space");

  await page
    .locator(".bp6-card", { hasText: "E2E-SAT" })
    .getByRole("link")
    .click();
  await expect(page).toHaveURL("/satellites/1");

  await expect(page.getByText("No TLEs registered.").first()).toBeVisible();

  const stats = page.locator("table").filter({ hasText: "Total Contact Time" });
  const rows = stats.locator("tbody tr td:first-child");
  await expect(rows).toHaveText(["E2E-GS-A", "E2E-GS-B"]);

  // 並べ替えは hydration の後にだけ効く。
  await stats.getByRole("columnheader", { name: "Ground Station" }).click();
  await expect(rows).toHaveText(["E2E-GS-B", "E2E-GS-A"]);

  const upcoming = page.locator("table").filter({ hasText: "Start Time" });
  await expect(upcoming.locator("tbody tr")).toHaveCount(1);
  await expect(upcoming.getByText("SCHEDULED")).toBeVisible();
});

function contactRow(table: Locator, contactId: string) {
  return table.getByRole("row").filter({
    has: table.page().getByRole("cell", { name: contactId, exact: true }),
  });
}

test("予定のコンタクトを cancel できる", async ({ page }) => {
  await page.goto("/satellites/1");
  const upcoming = page.locator("table").filter({ hasText: "Start Time" });
  await contactRow(upcoming, "100").getByRole("link").click();
  await expect(page).toHaveURL("/contacts/100");
  await expect(page.getByText("E2E-GS-A")).toBeVisible();
  await expect(page.getByText("SCHEDULED")).toBeVisible();

  await page.getByRole("button", { name: "Cancel" }).click();

  await expect(page.getByText("CANCELED")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
});

test("終わったコンタクトの過去の一覧と blob file を表示する", async ({
  page,
}) => {
  await page.goto("/satellites/1/contacts");
  const past = page.locator("table").filter({ hasText: "Start Time" });
  await expect(past.getByText("COMPLETED")).toBeVisible();

  await contactRow(past, "101").getByRole("link").click();
  await expect(page).toHaveURL("/contacts/101");
  await expect(
    page.getByRole("link", { name: "e2e-downlink.bin (2.00 KiB)" }),
  ).toBeVisible();
});

test("無い衛星は 404 を返す", async ({ request }) => {
  const response = await request.get("/satellites/999");
  expect(response.status()).toBe(404);
});
