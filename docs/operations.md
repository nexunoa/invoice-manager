# お客さまに提供するときの運用手順

公開デモ（誰でも触れる環境）と、お客さまが実際に使う本番は、**別の Vercel プロジェクト・別の Neon の DB** で動かします。
同じリポジトリ・同じコードで、環境変数 `APP_MODE` だけが違います。

| | 公開デモ | お客さま用の本番 |
| --- | --- | --- |
| `APP_MODE` | `demo`（未設定でも同じ） | `service` |
| ログイン画面の「〜として体験」 | あり | なし（押しても作られない） |
| 見本の会社（`admin@invoice.example` など） | デプロイのたびに作り直す | 作らない |
| 毎日のバックアップ（`.github/workflows/backup.yml`） | 対象外 | 対象 |

## 1. お客さま用の本番を用意する（最初の1回）

1. Neon で、デモとは別のプロジェクトを作る（地域はシンガポール）
2. Vercel で、このリポジトリから新しいプロジェクトを作る（例：`invoice-manager-app`）
3. そのプロジェクトの Storage から 1. の Neon をつなぐ（`DATABASE_URL` と `DATABASE_URL_UNPOOLED` が入る）
4. 環境変数を設定する
   - `APP_MODE` = `service`
   - `CRON_SECRET` = 16文字以上のランダムな文字列（定期請求の自動作成に使う）
5. デプロイする（ビルドの途中でマイグレーションだけが行われる）
6. 独自ドメインを付ける場合は、Vercel の Domains で追加する（例：`invoice.nexunoa.jp`）

> Vercel の無料プラン（Hobby）は個人・非商用向けとされています。お金をいただく本番は有料プラン（Pro）が必要になる見込みです。
> Neon の無料プランで戻せるのは直近6時間だけです。有料（Launch）なら最大7日前まで戻せます。

## 2. お客さまの会社を作る

手元のパソコンで、本番の DB の接続文字列（Neon の「直接接続」の方）を指定して実行します。
接続文字列は `.env.local` に書かず、その場で指定してください（デモの DB と取り違えないため）。

```bash
# お試し（14日）で作る。会社ID と、管理者の初期パスワードが表示される（二度と表示されない）
DATABASE_URL="postgres://…" npm run tenant -- create --company "株式会社サンプル" --email yamada@sample.co.jp --name "山田 太郎" --trial 14

# 会社の一覧（状態・お試しの期限・社員の数）
DATABASE_URL="postgres://…" npm run tenant -- list
```

- 初期パスワードは、メールとは別の方法（電話・面談・別のメッセージ）で伝える
- お客さまの管理者は、ログイン後に「設定 → 社員と権限 → 社員を加える」で社員を増やせる（初期パスワードは画面に1回だけ表示）
- 自分のパスワードは、右上のメニュー →「パスワードの変更」で変えられる
- 社員が退職したら「ログインを止める」（作った書類と履歴は残る）。パスワードを忘れたら「パスワード再発行」

## 3. お試し → 本契約・停止

```bash
# お試しのあと続けるとき（期限がなくなる）
DATABASE_URL="postgres://…" npm run tenant -- plan --company-id <会社ID> --status active

# お試しを延ばすとき（今日から N 日）
DATABASE_URL="postgres://…" npm run tenant -- plan --company-id <会社ID> --status trial --trial 7

# 解約・未払いで止めるとき
DATABASE_URL="postgres://…" npm run tenant -- plan --company-id <会社ID> --status suspended

# お客さまの管理者がパスワードを忘れたとき
DATABASE_URL="postgres://…" npm run tenant -- reset-password --email yamada@sample.co.jp
```

- お試しの期限（最終日の 23:59）を過ぎた会社と、停止した会社は、ログインすると「ご利用期間が終わりました」の画面になる。**データは消えない**
- その画面でも、管理者は全データを書き出せる（次の 4.）
- お試し中は、画面の上に「無料お試し中（○月○日まで・あと○日）」が出る

## 4. 解約したときのデータの返却

お客さまの管理者が「設定 → 全データの書き出し」（停止後はログイン後の画面）からダウンロードできます。

- 「CSV を書き出す」：取引先・品目・見積書と請求書・明細・入金・履歴・定期請求・会社の設定・社員を、Excel で開ける CSV にして ZIP で
- 「発行済みの PDF も含める」：発行した見積書・請求書・領収書の PDF も入る（書類 200件で約8秒・約8MB）
- 請求書などは法律で原則7年間の保存が必要なので、お客さまに保管してもらう

データを消すときは、お客さまに書き出してもらったのを確かめてから、本番の DB で次を実行します（元に戻せません）。

```sql
-- 会社ID を確かめてから
begin;
delete from auth.users where id in (select id from public.profiles where company_id = '<会社ID>');
delete from public.companies where id = '<会社ID>';
commit;
```

## 5. 毎日のバックアップ

`.github/workflows/backup.yml` が毎日 3:30（日本時間）に本番の DB をまるごと書き出し、暗号化して GitHub に30日間保管します。
GitHub の Settings → Secrets and variables → Actions に、次の2つを設定すると動きます（設定するまでは何もしません）。

- `BACKUP_DATABASE_URL`：本番の DB の接続文字列（Neon の「直接接続」の方）
- `BACKUP_PASSPHRASE`：暗号化の合言葉（32文字以上。**なくすと戻せない**ので、パスワード管理ソフトなどに保管）

このリポジトリは公開されているため、保管したファイルは GitHub にログインした人なら取り出せます。暗号化しているので中身は読めませんが、リポジトリを非公開にするとより安全です。

### バックアップから戻す

1. GitHub の Actions →「毎日のバックアップ」→ 戻したい日の実行 → Artifacts からダウンロードして展開する
2. 戻し先の DB（新しい Neon のプロジェクトやブランチ）で、ロールを先に作る

   ```sql
   create role anon nologin noinherit;
   create role authenticated nologin noinherit;
   grant anon, authenticated to current_user;
   ```

3. 復号して戻す

   ```bash
   gpg --decrypt invoice-manager-YYYYMMDD-HHMM.dump.gpg > backup.dump   # 合言葉を聞かれる
   pg_restore --no-owner --dbname="<戻し先の接続文字列>" backup.dump
   ```

4. Vercel の `DATABASE_URL` を戻し先に切り替えて、再デプロイする
