import "server-only";

/** サーバー専用の環境変数。足りなければ使うときに分かるようにする。 */
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`環境変数 ${name} が設定されていません（.env.example を参照）`);
  return value;
}

function positiveInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * 動かし方（APP_MODE）
 *   demo（既定）：公開デモ。ログイン画面の「〜として体験」と見本の会社がある
 *   service：お客さまが使う本番。デモの入り口と見本の会社を作らない（デモとは別の DB・Vercel プロジェクトで動かす）
 */
export type AppMode = "demo" | "service";
export function appMode(): AppMode {
  return process.env.APP_MODE === "service" ? "service" : "demo";
}

export const serverEnv = {
  get databaseUrl() {
    return required("DATABASE_URL");
  },
  get cronSecret() {
    return process.env.CRON_SECRET ?? "";
  },
  /** 同時に存在できるデモ会社の上限（1社あたり約 3MB） */
  get demoMaxActive() {
    return positiveInt("DEMO_MAX_ACTIVE", 50);
  },
  /** 同じ接続元から1時間に作れるデモ環境の数（大量作成の対策） */
  get demoCreateLimitPerHour() {
    return positiveInt("DEMO_CREATE_LIMIT_PER_HOUR", 30);
  },
};
