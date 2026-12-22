import { readFile } from "node:fs/promises";
import postgres from "postgres";
import { createCompany } from "../../src/lib/tenant/provision";
import { expect, expectToast, test } from "./fixtures";

/**
 * お客さまの会社としての使い方（運営が会社を作る → 管理者がログイン → 社員を加える → パスワード変更 →
 * 全データの書き出し → お試しが終わると画面が止まり、書き出しだけできる）。
 * 会社を DB に直接作るので、ローカル・CI だけで実行する。
 */
test.skip(!!process.env.E2E_BASE_URL, "公開環境では実行しない（DB に会社を直接作るため）");

const sql = postgres(process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/im", { max: 1, onnotice: () => {} });
test.afterAll(async () => { await sql.end(); });

test("お試しの会社の管理者が、社員を加え・パスワードを変え・全データを書き出せる。期限が過ぎると書き出しだけになる", async ({ page }) => {
  const id = Date.now().toString(36);
  const adminEmail = `owner-${id}@customer.example`;
  const tenant = await createCompany(sql, { companyName: `株式会社お試し${id}`, adminEmail, adminName: "お試し 太郎", trialDays: 14 });

  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "デモを体験する" })).toBeVisible(); // 公開デモの設定では、デモの入り口はそのまま
  await page.getByLabel("メールアドレス").fill(adminEmail);
  await page.getByLabel("パスワード").fill(tenant.password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await page.waitForURL(/\/dashboard$/);
  await expect(page.getByRole("note").filter({ hasText: "無料お試し中" })).toContainText("あと14日");

  // 社員を加える → 初期パスワードが1回だけ表示される
  await page.goto("/settings");
  await page.getByRole("button", { name: "社員を加える" }).click();
  const dialog = page.getByRole("dialog", { name: "社員を加える" });
  await dialog.getByLabel("名前").fill("経理 花子");
  await dialog.getByLabel("メールアドレス").fill(`staff-${id}@customer.example`);
  await dialog.getByLabel("権限").selectOption("approver");
  await dialog.getByRole("button", { name: "加える" }).click();
  const staffPassword = await page.getByTestId("initial-password").textContent();
  expect(staffPassword).toMatch(/^[A-Za-z2-9]{16}$/);
  await page.getByRole("button", { name: "閉じる" }).first().click();
  await expect(page.getByText(`staff-${id}@customer.example`)).toBeVisible();

  // 自分のパスワードを変える
  await page.goto("/account");
  await page.locator("#pw-current").fill(tenant.password);
  await page.locator("#pw-next").fill("my-new-password-2026");
  await page.locator("#pw-confirm").fill("my-new-password-2026");
  await page.getByRole("button", { name: "変更する" }).click();
  await expectToast(page, "パスワードを変更しました");

  // 全データの書き出し（ZIP）
  await page.goto("/settings");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "CSV を書き出す" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^InvoiceManager_.*\.zip$/);
  const bytes = await readFile((await download.path())!);
  expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
  expect(bytes.includes(Buffer.from("社員.csv"))).toBe(true);
  expect(bytes.includes(Buffer.from(`staff-${id}@customer.example`))).toBe(true);

  // お試しの期限が過ぎると、画面は止まり、書き出しだけできる
  await sql`update companies set trial_ends_at = now() - interval '1 minute' where id = ${tenant.companyId}`;
  await page.goto("/invoices");
  await page.waitForURL(/\/locked$/);
  await expect(page.getByRole("heading", { name: "無料お試しの期間が終わりました" })).toBeVisible();
  await expect(page.getByRole("link", { name: "全データを書き出す（CSV）" })).toBeVisible();
  const pdf = await page.request.get(`/api/documents/00000000-0000-0000-0000-000000000000/pdf`);
  expect(pdf.status()).toBe(401);

  // 片付け
  const users = await sql<{ id: string }[]>`select id from profiles where company_id = ${tenant.companyId}`;
  await sql`delete from companies where id = ${tenant.companyId}`;
  await sql`delete from auth.users where id = any(${users.map((u) => u.id)}::uuid[])`;
});
