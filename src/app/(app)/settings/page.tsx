import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/common/page-header";
import { MemberRoleSelect } from "@/components/settings/member-role";
import { SettingsForm } from "@/components/settings/settings-form";
import { AddMemberButton, MemberActions } from "@/components/account/members";
import { ExportCard } from "@/components/account/export-card";
import { asCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getIssuerSettings } from "@/lib/data/documents";
import { ROLE_DESCRIPTION, ROLE_LABEL, can, type AppRole } from "@/lib/domain/labels";

export const metadata = { title: "設定" };

export default async function SettingsPage() {
  const { s, members, user } = await asCurrentUser(async (tx, user) => ({
    user,
    s: await getIssuerSettings(tx),
    members: await tx<{ id: string; display_name: string; title: string | null; role: AppRole; email: string | null }[]>`
      select p.id, p.display_name, p.title, p.role, null::text email from profiles p
       order by array_position(array['admin','approver','member','viewer']::app_role[], p.role), p.display_name`,
  }));
  const admin = can.settings(user.role);
  // ログイン用のメールアドレスと、ログインできる状態か（auth.users はアプリのロールで読めないので、同じ会社の分だけ所有者の接続で読む）
  const logins = new Map(
    (await db()<{ id: string; email: string | null; active: boolean }[]>`
      select u.id, u.email, (u.encrypted_password is not null) active
        from auth.users u join profiles p on p.id = u.id
       where p.company_id = ${user.companyId} and not u.is_anonymous`).map((r) => [r.id, r]),
  );
  // 社員の追加・パスワードの再発行は、お客さまの会社の管理者だけ（デモ・見本の会社では出さない）
  const manageAccounts = admin && !user.isDemo && !user.isShowcase;
  return (
    <div className="space-y-5">
      <PageHeader title="設定" description="会社の情報・書類の計算と承認のルール・社員の権限。" />
      <div className="grid gap-5 xl:grid-cols-[1fr_26rem]">
        <SettingsForm
          editable={admin}
          initial={{
            company_name: user.companyName, legal_name: s.legal_name, postal_code: s.postal_code ?? "", address: s.address ?? "", phone: s.phone ?? "",
            email: s.email ?? "", registration_number: s.registration_number ?? "", bank_account: s.bank_account ?? "", rounding: s.rounding,
            approval_threshold: String(s.approval_threshold), quote_valid_days: String(s.quote_valid_days),
            invoice_prefix: s.invoice_prefix, quote_prefix: s.quote_prefix, receipt_prefix: s.receipt_prefix,
            default_invoice_notes: s.default_invoice_notes ?? "", default_quote_notes: s.default_quote_notes ?? "", show_seal: s.show_seal, seal_text: s.seal_text ?? s.legal_name.slice(0, 12),
          }}
        />
        <div className="space-y-5">
          <Card className="gap-0 py-0">
            <CardHeader className="border-b py-4">
              <div className="flex items-start justify-between gap-3">
                <div className="grid gap-1.5">
                  <CardTitle className="text-base">社員と権限</CardTitle>
                  <CardDescription>権限の確認は画面だけでなく、データベースでも行っています。</CardDescription>
                </div>
                {manageAccounts && <AddMemberButton />}
              </div>
            </CardHeader>
            <Table>
              <TableHeader><TableRow><TableHead>名前</TableHead><TableHead>権限</TableHead></TableRow></TableHeader>
              <TableBody>
                {members.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell>
                      <div className="font-medium">{m.display_name}{m.id === user.userId && <Badge variant="info" className="ml-2">あなた</Badge>}</div>
                      {m.title && <div className="text-xs text-muted-foreground">{m.title}</div>}
                      {manageAccounts && logins.get(m.id) && (
                        <div className="text-xs text-muted-foreground">
                          {logins.get(m.id)!.email}
                          {!logins.get(m.id)!.active && <Badge variant="neutral" className="ml-2">ログイン停止中</Badge>}
                        </div>
                      )}
                      {manageAccounts && m.id !== user.userId && logins.get(m.id) && (
                        <div className="mt-2">
                          <MemberActions id={m.id} name={m.display_name} email={logins.get(m.id)!.email} active={logins.get(m.id)!.active} />
                        </div>
                      )}
                    </TableCell>
                    <TableCell>{admin ? <MemberRoleSelect id={m.id} name={m.display_name} role={m.role} /> : ROLE_LABEL[m.role]}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          {admin && <ExportCard />}
          <Card>
            <CardHeader><CardTitle className="text-base">権限でできること</CardTitle></CardHeader>
            <CardContent>
              <dl className="grid gap-3 text-sm">
                {(Object.keys(ROLE_LABEL) as AppRole[]).map((r) => (
                  <div key={r}><dt className="font-medium">{ROLE_LABEL[r]}</dt><dd className="text-muted-foreground">{ROLE_DESCRIPTION[r]}</dd></div>
                ))}
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
