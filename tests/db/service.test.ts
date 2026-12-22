import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember, createCompany, disableMember, EmailTakenError, resetMemberPassword, setPlan, setOwnPassword,
} from "@/lib/tenant/provision";
import { verifyPassword } from "@/lib/password";
import { as, connect, createTenant, dropTenant, errorOf, type TestTenant } from "./helpers";

/** お客さまの会社とアカウントを作る処理（運営のコマンドと管理者の画面が使う） */
const sql = connect();
let demo: TestTenant;
const companies: string[] = [];
const suffix = Date.now().toString(36);
const email = (s: string) => `${s}-${suffix}@service-test.example`;

beforeAll(async () => { demo = await createTenant(sql, 41); });
afterAll(async () => {
  await dropTenant(sql, demo);
  const users = await sql<{ id: string }[]>`select id from profiles where company_id = any(${companies}::uuid[])`;
  await sql`delete from companies where id = any(${companies}::uuid[])`;
  await sql`delete from auth.users where id = any(${users.map((u) => u.id)}::uuid[])`;
  await sql.end();
});

describe("会社と管理者を作る", () => {
  it("お試しで作ると、管理者が自分の会社だけを見られる。設定・採番もそのまま使える", async () => {
    const r = await createCompany(sql, { companyName: "株式会社テスト商事", adminEmail: email("Owner"), adminName: "山本 一郎", trialDays: 14 });
    companies.push(r.companyId);
    expect(r.password).toHaveLength(16);
    const [u] = await sql<{ email: string; encrypted_password: string }[]>`select email, encrypted_password from auth.users where id = ${r.adminId}`;
    expect(u.email).toBe(email("owner"));
    expect(await verifyPassword(r.password, u.encrypted_password)).toBe(true);
    const [c] = await sql`select plan_status, trial_ends_at, is_demo, is_showcase from companies where id = ${r.companyId}`;
    expect(c).toMatchObject({ plan_status: "trial", is_demo: false, is_showcase: false });

    const seen = await as(sql, r.adminId, (tx) => tx`select id from companies`);
    expect(seen.map((x) => x.id)).toEqual([r.companyId]);
    // 取引先を登録して、請求書を作って発行できる（空の会社から使い始められる）
    const doc = await as(sql, r.adminId, async (tx) => {
      const [cl] = await tx`insert into clients (company_id, code, name) values (${r.companyId}, 'C001', '取引先A') returning id`;
      const [saved] = await tx<{ id: string; version: number }[]>`select * from public.save_document(null, 'invoice', ${tx.json({
        client_id: cl.id, title: "初めての請求", issue_date: "2026-12-22", due_date: "2027-01-31",
        lines: [{ description: "作業", quantity: 1, unit: "式", unit_price: 10000, tax_rate: 10 }],
      } as never)}, null)`;
      return saved;
    });
    const issued = await as(sql, r.adminId, (tx) => tx`select public.issue_document(${doc.id}, ${doc.version}) as r`);
    expect(issued).toHaveLength(1);
    const [d] = await sql`select number, total from documents where id = ${doc.id}`;
    expect(d.number).toMatch(/^INV-\d{4}-0001$/);
    expect(d.total).toBe(11000);
  });

  it("同じメールアドレスでは作れない（大文字・小文字の違いも同じとみなす）", async () => {
    await expect(createCompany(sql, { companyName: "別会社", adminEmail: email("OWNER"), adminName: "x" })).rejects.toBeInstanceOf(EmailTakenError);
  });
});

describe("社員の追加・パスワード", () => {
  let companyId = "";
  let adminId = "";
  beforeAll(async () => {
    const r = await createCompany(sql, { companyName: "株式会社メンバー", adminEmail: email("admin2"), adminName: "管理 太郎" });
    companies.push(r.companyId);
    companyId = r.companyId;
    adminId = r.adminId;
  });

  it("社員を加えると、その会社の社員としてログインできる", async () => {
    const m = await sql.begin((tx) => addMember(tx, companyId, { email: email("staff"), displayName: "社員 花子", role: "member" }));
    const [p] = await sql`select company_id, role from profiles where id = ${m.userId}`;
    expect(p).toMatchObject({ company_id: companyId, role: "member" });
    const [u] = await sql`select encrypted_password from auth.users where id = ${m.userId}`;
    expect(await verifyPassword(m.password, u.encrypted_password)).toBe(true);
  });

  it("ほかの会社（デモ）の社員のパスワードは作り直せず、ログインも止められない", async () => {
    const other = demo.staff.member;
    expect(await sql.begin((tx) => resetMemberPassword(tx, companyId, other))).toBeNull();
    expect(await sql.begin((tx) => disableMember(tx, companyId, other))).toBe(false);
  });

  it("ログインを止めるとセッションも消え、パスワードの作り直しで戻せる", async () => {
    const m = await sql.begin((tx) => addMember(tx, companyId, { email: email("leaver"), displayName: "退職 次郎", role: "viewer" }));
    await sql`insert into auth.sessions (token_hash, user_id, expires_at) values (${`t-${suffix}`}, ${m.userId}, now() + interval '1 day')`;
    expect(await sql.begin((tx) => disableMember(tx, companyId, m.userId))).toBe(true);
    const [u] = await sql`select encrypted_password from auth.users where id = ${m.userId}`;
    expect(u.encrypted_password).toBeNull();
    expect(await sql`select 1 from auth.sessions where user_id = ${m.userId}`).toHaveLength(0);
    const pw = await sql.begin((tx) => resetMemberPassword(tx, companyId, m.userId));
    const [u2] = await sql`select encrypted_password from auth.users where id = ${m.userId}`;
    expect(await verifyPassword(pw!, u2.encrypted_password)).toBe(true);
  });

  it("自分のパスワードを変えると、この端末以外のセッションが終わる", async () => {
    await sql`insert into auth.sessions (token_hash, user_id, expires_at) values
      (${`keep-${suffix}`}, ${adminId}, now() + interval '1 day'), (${`other-${suffix}`}, ${adminId}, now() + interval '1 day')`;
    await sql.begin((tx) => setOwnPassword(tx, adminId, "new-password-123", `keep-${suffix}`));
    const rest = await sql`select token_hash from auth.sessions where user_id = ${adminId}`;
    expect(rest.map((r) => r.token_hash)).toEqual([`keep-${suffix}`]);
    const [u] = await sql`select encrypted_password from auth.users where id = ${adminId}`;
    expect(await verifyPassword("new-password-123", u.encrypted_password)).toBe(true);
    await sql`delete from auth.sessions where user_id = ${adminId}`;
  });
});

describe("契約の状態", () => {
  it("運営のコマンドで変えられる。デモの会社は変えられない", async () => {
    const r = await createCompany(sql, { companyName: "株式会社プラン", adminEmail: email("plan"), adminName: "x", trialDays: 14 });
    companies.push(r.companyId);
    expect(await setPlan(sql, r.companyId, "active")).toBe(true);
    const [c] = await sql`select plan_status, trial_ends_at from companies where id = ${r.companyId}`;
    expect(c).toMatchObject({ plan_status: "active", trial_ends_at: null });
    expect(await setPlan(sql, demo.companyId, "suspended")).toBe(false);
  });

  it("お客さまの管理者は契約の状態を変えられない（列の権限）", async () => {
    const r = await createCompany(sql, { companyName: "株式会社ずる", adminEmail: email("cheat"), adminName: "x", trialDays: 1 });
    companies.push(r.companyId);
    const err = await errorOf(as(sql, r.adminId, (tx) => tx`update companies set plan_status = 'active', trial_ends_at = null where id = ${r.companyId}`));
    expect(err).toMatch(/permission denied/);
  });
});
