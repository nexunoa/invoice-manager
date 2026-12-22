import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/common/page-header";
import { PasswordForm } from "@/components/account/password-form";
import { requireUser } from "@/lib/auth";
import { PASSWORD_MIN_LENGTH } from "@/lib/tenant/provision";

export const metadata = { title: "パスワードの変更" };

export default async function AccountPage() {
  const user = await requireUser();
  const usable = !user.isDemo && !user.isShowcase && !user.isAnonymous;
  return (
    <div className="space-y-5">
      <PageHeader title="パスワードの変更" description="ログインに使うパスワードを変えます。変えると、ほかの端末ではログインし直しになります。" />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{user.displayName} さんのパスワード</CardTitle>
          {!usable && <CardDescription>デモ・見本の会社では、パスワードは変更できません。</CardDescription>}
        </CardHeader>
        {usable && (
          <CardContent>
            <PasswordForm minLength={PASSWORD_MIN_LENGTH} />
          </CardContent>
        )}
      </Card>
    </div>
  );
}
