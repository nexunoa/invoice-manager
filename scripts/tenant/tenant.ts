/**
 * お客さまの会社の管理（運営側のコマンド。お客さま用の本番の DB に対して、手元から実行する）
 *
 *   npm run tenant -- list
 *       会社の一覧（契約の状態・お試しの期限・社員の数）
 *   npm run tenant -- create --company "株式会社サンプル" --email admin@example.co.jp --name "山田 太郎" [--trial 14]
 *       会社と最初の管理者を作る。--trial を付けるとお試し（日数）、付けないと本契約。初期パスワードを表示する
 *   npm run tenant -- plan --company-id <ID> --status active|trial|suspended [--trial 14]
 *       契約の状態を変える（お試し → 本契約、解約・未払いで停止、お試しの延長 など）
 *   npm run tenant -- reset-password --email admin@example.co.jp
 *       その人のパスワードを作り直す（管理者がパスワードを忘れたとき）
 *
 * 接続先は DATABASE_URL_UNPOOLED または DATABASE_URL。お客さま用の本番に向けるときは、
 *   DATABASE_URL="<本番の接続文字列>" npm run tenant -- list
 * のように、その場で指定する（.env.local に本番の接続文字列を置かない）。
 * デモ・見本の会社は対象外。
 */
import { parseArgs } from "node:util";
import postgres from "postgres";
import { toPostgresJsUrl } from "../../src/lib/db/url";
import { createCompany, DEFAULT_TRIAL_DAYS, normalizeEmail, resetMemberPassword, setPlan, type PlanStatus } from "../../src/lib/tenant/provision";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      company: { type: "string" },
      email: { type: "string" },
      name: { type: "string" },
      trial: { type: "string" },
      "company-id": { type: "string" },
      status: { type: "string" },
    },
  });
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!url) fail("DATABASE_URL を指定してください");
  const sql = postgres(toPostgresJsUrl(url), { max: 1, prepare: false, onnotice: () => {} });
  const trialDays = values.trial !== undefined ? Number(values.trial) : undefined;
  if (trialDays !== undefined && !(Number.isInteger(trialDays) && trialDays > 0 && trialDays <= 90)) fail("--trial は 1〜90 の日数にしてください");
  try {
    switch (command) {
      case "list": {
        const rows = await sql`
          select c.id, c.name, c.plan_status, c.trial_ends_at, c.created_at, count(p.id)::int members
            from public.companies c left join public.profiles p on p.company_id = c.id
           where not c.is_demo and not c.is_showcase
           group by c.id order by c.created_at`;
        if (rows.length === 0) console.log("お客さまの会社はまだありません");
        console.table(rows.map((r) => ({
          ID: r.id, 会社名: r.name, 状態: r.plan_status, お試しの期限: r.trial_ends_at?.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) ?? "", 社員: r.members,
        })));
        break;
      }
      case "create": {
        if (!values.company || !values.email || !values.name) fail("--company・--email・--name を指定してください");
        const r = await createCompany(sql, { companyName: values.company, adminEmail: values.email, adminName: values.name, trialDays });
        console.log("会社を作りました");
        console.log(`  会社ID        : ${r.companyId}`);
        console.log(`  契約          : ${r.trialEndsAt ? `お試し（${r.trialEndsAt.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })} まで）` : "本契約"}`);
        console.log(`  ログイン      : ${normalizeEmail(values.email)}`);
        console.log(`  初期パスワード: ${r.password}`);
        console.log("初期パスワードは安全な方法で伝え、最初のログインのあと変えてもらってください（この表示は二度と出ません）");
        break;
      }
      case "plan": {
        const status = values.status as PlanStatus;
        if (!values["company-id"] || !["trial", "active", "suspended"].includes(status ?? "")) fail("--company-id と --status（active / trial / suspended）を指定してください");
        const ok = await setPlan(sql, values["company-id"], status, { trialDays: trialDays ?? DEFAULT_TRIAL_DAYS });
        if (!ok) fail("会社が見つかりません（デモ・見本の会社は変更できません）");
        console.log(`契約の状態を ${status} にしました`);
        break;
      }
      case "reset-password": {
        if (!values.email) fail("--email を指定してください");
        const [u] = await sql<{ id: string; company_id: string }[]>`
          select u.id, p.company_id from auth.users u join public.profiles p on p.id = u.id
            join public.companies c on c.id = p.company_id
           where lower(u.email) = ${normalizeEmail(values.email)} and not c.is_demo and not c.is_showcase`;
        if (!u) fail("その人が見つかりません");
        const password = await sql.begin((tx) => resetMemberPassword(tx, u.company_id, u.id));
        console.log(`新しい初期パスワード: ${password}`);
        break;
      }
      default:
        fail("使い方：npm run tenant -- list | create | plan | reset-password（くわしくは scripts/tenant/tenant.ts の先頭）");
    }
  } finally {
    await sql.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
