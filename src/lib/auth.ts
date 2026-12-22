import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { asUser, type Tx } from "@/lib/db";
import type { AppRole } from "@/lib/domain/labels";
import { readSession } from "@/lib/session";
import { accessState, type AccessState, type PlanStatus } from "@/lib/tenant/provision";

export type CurrentUser = {
  userId: string;
  role: AppRole;
  companyId: string;
  companyName: string;
  displayName: string;
  isDemo: boolean;
  isAnonymous: boolean;
  approvalThreshold: number;
  isShowcase: boolean;
  /** 契約の状態（お試し・本契約・停止）と、お試しの終わる日時 */
  plan: PlanStatus;
  trialEndsAt: Date | null;
  /** 使える状態か（お試しが終わった・停止中なら画面は使えず、/locked を表示する） */
  access: AccessState;
};

/** ログインのセッション（Cookie）を DB で確かめて、利用者 ID を返す */
export const getAuthUserId = cache(async (): Promise<{ id: string; isAnonymous: boolean } | null> => readSession());

/** ログイン中の利用者と所属会社（未ログイン・未登録なら null） */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const auth = await getAuthUserId();
  if (!auth) return null;
  const rows = await asUser(auth.id, (tx) => tx<{
    role: AppRole; company_id: string; company_name: string; display_name: string; is_demo: boolean; approval_threshold: number;
    is_showcase: boolean; plan_status: PlanStatus; trial_ends_at: Date | null;
  }[]>`
    select p.role, p.company_id, c.name company_name, p.display_name, c.is_demo, s.approval_threshold,
           c.is_showcase, c.plan_status, c.trial_ends_at
      from profiles p join companies c on c.id = p.company_id join company_settings s on s.company_id = c.id
     where p.id = ${auth.id}`);
  const row = rows[0];
  if (!row) return null;
  return {
    userId: auth.id,
    role: row.role,
    companyId: row.company_id,
    companyName: row.company_name,
    displayName: row.display_name,
    isDemo: row.is_demo,
    isAnonymous: auth.isAnonymous,
    approvalThreshold: row.approval_threshold,
    isShowcase: row.is_showcase,
    plan: row.plan_status,
    trialEndsAt: row.trial_ends_at,
    access: accessState(row.plan_status, row.trial_ends_at),
  };
});

/** ログインが必要な画面・処理の入口。お試しが終わった・停止中の会社は /locked へ（データの読み書きをさせない） */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.access !== "ok") redirect("/locked");
  return user;
}

/** 役割が足りなければトップへ（画面用。Server Actions は DB の関数・RLS が最終的に断る） */
export async function requireRole(roles: AppRole[]): Promise<CurrentUser> {
  const user = await requireUser();
  if (!roles.includes(user.role)) redirect("/dashboard");
  return user;
}

/** ログイン中の利用者として RLS 付きで実行（データ取得と Server Actions の入口） */
export async function asCurrentUser<T>(fn: (tx: Tx, user: CurrentUser) => Promise<T>): Promise<T> {
  const user = await requireUser();
  return asUser(user.userId, (tx) => fn(tx, user));
}

/** API（Route Handler）用：リダイレクトせず null を返す。使えない状態の会社も null */
export async function apiUser(): Promise<CurrentUser | null> {
  const user = await getCurrentUser();
  return user && user.access === "ok" ? user : null;
}
