/**
 * お客さまの会社とアカウントを作る・変える処理（データベース所有者の接続で実行する）。
 *
 * 運営側のコマンド（scripts/tenant/tenant.ts）と、管理者の画面（src/lib/actions/members.ts）の両方から使う。
 * ここでは権限を確かめないので、呼ぶ側で「運営のコマンドである」か「その会社の管理者である」かを必ず確かめること。
 * どの処理も company_id で対象の会社を絞り、ほかの会社の利用者には触れない。
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { hashPassword } from "../password";

export type MemberRole = "admin" | "approver" | "member" | "viewer";
export type PlanStatus = "trial" | "active" | "suspended";

/** 自分で決めるパスワードの最短の長さ */
export const PASSWORD_MIN_LENGTH = 12;
/** お試しの日数（Nexunoa の「2週間無料」） */
export const DEFAULT_TRIAL_DAYS = 14;

// 見間違えやすい文字（0/O、1/l/I）を除いた英数字
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** 初期パスワード（16文字・約92ビット）。お客さまには最初のログインのあと自分で変えてもらう */
export function generatePassword(length = 16): string {
  const out: string[] = [];
  while (out.length < length) {
    for (const b of randomBytes(length * 2)) {
      // 剰余の偏りを出さないため、ALPHABET の長さの倍数に収まる値だけを使う
      if (b < 256 - (256 % ALPHABET.length)) out.push(ALPHABET[b % ALPHABET.length]);
      if (out.length === length) break;
    }
  }
  return out.join("");
}

/** お試しの終わり：今日から days 日後の、日本時間の 23:59:59（その日いっぱい使える） */
export function trialEndsAt(now: Date, days: number): Date {
  const jst = new Date(now.getTime() + 9 * 3600_000);
  const endJst = Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate() + days, 23, 59, 59);
  return new Date(endJst - 9 * 3600_000);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** 同じメールアドレスの利用者がいたときのエラー（画面にそのまま出せる文言） */
export class EmailTakenError extends Error {
  constructor() {
    super("このメールアドレスは既に使われています");
    this.name = "EmailTakenError";
  }
}

async function insertUser(tx: TransactionSql, email: string, password: string): Promise<string> {
  const id = randomUUID();
  const [exists] = await tx`select 1 from auth.users where lower(email) = ${normalizeEmail(email)}`;
  if (exists) throw new EmailTakenError();
  await tx`insert into auth.users (id, email, encrypted_password, is_anonymous)
           values (${id}, ${normalizeEmail(email)}, ${await hashPassword(password)}, false)`;
  return id;
}

export type NewTenant = {
  companyName: string;
  adminEmail: string;
  adminName: string;
  /** 指定するとお試し（trial）で作る。省略すると本契約（active） */
  trialDays?: number;
  now?: Date;
};

/** お客さまの会社と、最初の管理者を作る。管理者の初期パスワードを返す（ここでしか分からない） */
export async function createCompany(sql: Sql, input: NewTenant): Promise<{ companyId: string; adminId: string; password: string; trialEndsAt: Date | null }> {
  const companyName = input.companyName.trim();
  if (companyName.length < 1 || companyName.length > 100) throw new Error("会社名は1〜100文字にしてください");
  const now = input.now ?? new Date();
  const trialEnd = input.trialDays ? trialEndsAt(now, input.trialDays) : null;
  const password = generatePassword();
  const companyId = randomUUID();
  let adminId = "";
  await sql.begin(async (tx) => {
    adminId = await insertUser(tx, input.adminEmail, password);
    await tx`insert into public.companies (id, name, plan_status, trial_ends_at)
             values (${companyId}, ${companyName}, ${trialEnd ? "trial" : "active"}, ${trialEnd})`;
    await tx`insert into public.company_settings (company_id, legal_name, seal_text)
             values (${companyId}, ${companyName}, ${companyName.slice(0, 12)})`;
    await tx`insert into public.profiles (id, company_id, role, display_name)
             values (${adminId}, ${companyId}, 'admin', ${input.adminName.trim().slice(0, 50) || "管理者"})`;
  });
  return { companyId, adminId, password, trialEndsAt: trialEnd };
}

/** 会社に社員を加える。初期パスワードを返す */
export async function addMember(
  tx: TransactionSql,
  companyId: string,
  input: { email: string; displayName: string; role: MemberRole; title?: string | null },
): Promise<{ userId: string; password: string }> {
  const password = generatePassword();
  const userId = await insertUser(tx, input.email, password);
  await tx`insert into public.profiles (id, company_id, role, display_name, title)
           values (${userId}, ${companyId}, ${input.role}, ${input.displayName}, ${input.title || null})`;
  return { userId, password };
}

/** その会社の、ログインできる（匿名でない）社員か */
async function memberOf(tx: TransactionSql, companyId: string, userId: string): Promise<boolean> {
  const [row] = await tx`
    select 1 from public.profiles p join auth.users u on u.id = p.id
     where p.id = ${userId} and p.company_id = ${companyId} and not u.is_anonymous`;
  return !!row;
}

/** 社員のパスワードを作り直す（ログイン中の端末はすべてログアウトになる）。新しい初期パスワードを返す */
export async function resetMemberPassword(tx: TransactionSql, companyId: string, userId: string): Promise<string | null> {
  if (!(await memberOf(tx, companyId, userId))) return null;
  const password = generatePassword();
  await tx`update auth.users set encrypted_password = ${await hashPassword(password)}, updated_at = now() where id = ${userId}`;
  await tx`delete from auth.sessions where user_id = ${userId}`;
  return password;
}

/**
 * 社員のログインを止める（退職など）。作った書類の記録を残すため、利用者は消さずにパスワードを無効にする。
 * もう一度使うときは resetMemberPassword で新しいパスワードを出す。
 */
export async function disableMember(tx: TransactionSql, companyId: string, userId: string): Promise<boolean> {
  if (!(await memberOf(tx, companyId, userId))) return false;
  await tx`update auth.users set encrypted_password = null, updated_at = now() where id = ${userId}`;
  await tx`delete from auth.sessions where user_id = ${userId}`;
  return true;
}

/** 自分のパスワードを変える（この端末以外のログインはすべて終わる） */
export async function setOwnPassword(tx: TransactionSql, userId: string, password: string, keepTokenHash?: string): Promise<void> {
  await tx`update auth.users set encrypted_password = ${await hashPassword(password)}, updated_at = now() where id = ${userId}`;
  if (keepTokenHash) await tx`delete from auth.sessions where user_id = ${userId} and token_hash <> ${keepTokenHash}`;
  else await tx`delete from auth.sessions where user_id = ${userId}`;
}

/** 契約の状態を変える（運営側のコマンドだけが使う） */
export async function setPlan(sql: Sql, companyId: string, status: PlanStatus, opts: { trialDays?: number; now?: Date } = {}): Promise<boolean> {
  const now = opts.now ?? new Date();
  const trialEnd = status === "trial" ? trialEndsAt(now, opts.trialDays ?? DEFAULT_TRIAL_DAYS) : null;
  const rows = await sql`
    update public.companies set plan_status = ${status}, trial_ends_at = ${trialEnd}
     where id = ${companyId} and not is_demo and not is_showcase returning id`;
  return rows.length > 0;
}

export type AccessState = "ok" | "trial_ended" | "suspended";

/** 会社の契約の状態から、使える状態かを決める */
export function accessState(plan: PlanStatus, trialEndsAt: Date | null, now = new Date()): AccessState {
  if (plan === "suspended") return "suspended";
  if (plan === "trial" && (!trialEndsAt || trialEndsAt.getTime() <= now.getTime())) return "trial_ended";
  return "ok";
}
