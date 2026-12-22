-- 有料で提供するための土台：契約の状態（お試し・本契約・停止）
--
-- * companies.plan_status：trial=お試し中 / active=本契約 / suspended=停止（解約・未払いなど）
-- * companies.trial_ends_at：お試しの終わる日時（trial のときだけ使う）
--   お試しが終わった会社・停止した会社は、データは残したまま、ログインすると
--   「ご利用期間が終わりました」の画面になる（管理者は全データの書き出しだけできる。src/lib/auth.ts）
-- * 状態を変えるのは運営側のコマンドだけ（npm run tenant -- plan ...）。お客さまの管理者も変更できない
--   （companies の更新は name の列だけを許可している。20261107000003_rls.sql）
-- 既存の会社（見本・デモ）は active のまま変わらない。

alter table public.companies
  add column if not exists plan_status text not null default 'active'
    check (plan_status in ('trial', 'active', 'suspended')),
  add column if not exists trial_ends_at timestamptz;

alter table public.companies drop constraint if exists companies_trial_check;
alter table public.companies add constraint companies_trial_check
  check (plan_status <> 'trial' or trial_ends_at is not null);

comment on column public.companies.plan_status is 'trial=お試し中 / active=本契約 / suspended=停止';
comment on column public.companies.trial_ends_at is 'お試しの終わる日時（plan_status=trial のとき必須）';
