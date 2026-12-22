"use server";
/**
 * アカウントの管理（お客さまの会社で使う）
 *   管理者：社員を加える・パスワードを作り直す・ログインを止める
 *   全員：自分のパスワードを変える
 * auth.users はアプリのロールから触れない表なので、ここでは「ログイン中の利用者がその会社の管理者か」を
 * 確かめてから、データベース所有者の接続で書き込む（対象は必ず自分の会社の社員に絞る。src/lib/tenant/provision.ts）。
 * デモ・見本の会社では使えない（デモの社員はパスワードを持たない匿名の利用者のため）。
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { currentTokenHash, record, underLimit } from "@/lib/session";
import {
  addMember as addMemberRow, disableMember as disableMemberRow, EmailTakenError, PASSWORD_MIN_LENGTH,
  resetMemberPassword as resetMemberPasswordRow, setOwnPassword,
} from "@/lib/tenant/provision";
import { toFieldErrors } from "./errors";
import type { ActionResult } from "./result";

const NOT_ALLOWED = "デモ・見本の会社では、アカウントの追加やパスワードの変更はできません";

async function requireAccountAdmin(): Promise<CurrentUser | string> {
  const user = await requireUser();
  if (user.isDemo || user.isShowcase || user.isAnonymous) return NOT_ALLOWED;
  if (user.role !== "admin") return "社員の追加やパスワードの再発行ができるのは管理者だけです";
  return user;
}

const memberSchema = z.object({
  email: z.email("メールアドレスの形式が正しくありません").max(200),
  display_name: z.string().trim().min(1, "名前を入力してください").max(50, "名前は50文字以内にしてください"),
  title: z.string().trim().max(50, "役職は50文字以内にしてください").optional().or(z.literal("")),
  role: z.enum(["admin", "approver", "member", "viewer"], "権限を選んでください"),
});

/** 社員を加える。初期パスワードを返す（画面に1回だけ表示する） */
export async function addMember(input: z.input<typeof memberSchema>): Promise<ActionResult<{ password: string }>> {
  const user = await requireAccountAdmin();
  if (typeof user === "string") return { ok: false, error: user };
  const parsed = memberSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "入力内容を確認してください", fieldErrors: toFieldErrors(parsed.error) };
  const v = parsed.data;
  try {
    const { password } = await db().begin((tx) =>
      addMemberRow(tx, user.companyId, { email: v.email, displayName: v.display_name, role: v.role, title: v.title || null }));
    revalidatePath("/settings");
    return { ok: true, data: { password } };
  } catch (e) {
    if (e instanceof EmailTakenError) return { ok: false, error: e.message, fieldErrors: { email: e.message } };
    console.error(e);
    return { ok: false, error: "社員を追加できませんでした。時間をおいて再度お試しください" };
  }
}

const idSchema = z.string().uuid();

/** 社員のパスワードを作り直す（忘れたとき・ログインを止めた社員を戻すとき） */
export async function resetMemberPassword(userId: string): Promise<ActionResult<{ password: string }>> {
  const user = await requireAccountAdmin();
  if (typeof user === "string") return { ok: false, error: user };
  if (!idSchema.safeParse(userId).success) return { ok: false, error: "不正な操作です" };
  if (userId === user.userId) return { ok: false, error: "自分のパスワードは「パスワードの変更」から変えてください" };
  const password = await db().begin((tx) => resetMemberPasswordRow(tx, user.companyId, userId));
  if (!password) return { ok: false, error: "社員が見つかりません" };
  revalidatePath("/settings");
  return { ok: true, data: { password } };
}

/** 社員のログインを止める（書類の記録は残る） */
export async function disableMember(userId: string): Promise<ActionResult> {
  const user = await requireAccountAdmin();
  if (typeof user === "string") return { ok: false, error: user };
  if (!idSchema.safeParse(userId).success) return { ok: false, error: "不正な操作です" };
  if (userId === user.userId) return { ok: false, error: "自分のログインは止められません" };
  const done = await db().begin((tx) => disableMemberRow(tx, user.companyId, userId));
  if (!done) return { ok: false, error: "社員が見つかりません" };
  revalidatePath("/settings");
  return { ok: true };
}

const passwordSchema = z
  .object({
    current: z.string().min(1, "今のパスワードを入力してください"),
    next: z.string().min(PASSWORD_MIN_LENGTH, `新しいパスワードは${PASSWORD_MIN_LENGTH}文字以上にしてください`).max(200),
    confirm: z.string(),
  })
  .refine((v) => v.next === v.confirm, { path: ["confirm"], message: "確認のパスワードが一致しません" })
  .refine((v) => v.next !== v.current, { path: ["next"], message: "今と違うパスワードにしてください" });

/** 自分のパスワードを変える（ほかの端末のログインは終わる） */
export async function changeOwnPassword(input: z.input<typeof passwordSchema>): Promise<ActionResult> {
  const user = await requireUser();
  if (user.isDemo || user.isShowcase || user.isAnonymous) return { ok: false, error: NOT_ALLOWED };
  const parsed = passwordSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "入力内容を確認してください", fieldErrors: toFieldErrors(parsed.error) };
  const bucket = `password:user:${user.userId}`;
  if (!(await underLimit(bucket, 5, 15))) return { ok: false, error: "失敗が続いたため、15分ほどしてから再度お試しください" };
  const [row] = await db()<{ encrypted_password: string | null }[]>`select encrypted_password from auth.users where id = ${user.userId}`;
  if (!(await verifyPassword(parsed.data.current, row?.encrypted_password))) {
    await record(bucket);
    return { ok: false, error: "今のパスワードが正しくありません", fieldErrors: { current: "今のパスワードが正しくありません" } };
  }
  const keep = await currentTokenHash();
  await db().begin((tx) => setOwnPassword(tx, user.userId, parsed.data.next, keep ?? undefined));
  return { ok: true };
}
