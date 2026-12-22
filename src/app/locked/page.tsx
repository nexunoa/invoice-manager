import { redirect } from "next/navigation";
import { Download, LogOut } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";
import { signOut } from "@/lib/actions/session";
import { formatDateLong } from "@/lib/format";

export const metadata = { title: "ご利用期間の終了" };

/**
 * お試しが終わった・停止中の会社の利用者が見る画面。データは消さずに残し、
 * 管理者は全データを書き出せる（/api/export）。続ける場合は運営が契約の状態を変える。
 */
export default async function LockedPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.access === "ok") redirect("/dashboard");
  const trialEnded = user.access === "trial_ended";
  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg space-y-6">
        <Logo />
        <div className="space-y-3">
          <h1 className="text-2xl font-bold tracking-tight">{trialEnded ? "無料お試しの期間が終わりました" : "ご利用を停止しています"}</h1>
          <p className="text-keep text-sm text-muted-foreground">
            {trialEnded
              ? `${user.companyName} さまの無料お試しは${user.trialEndsAt ? ` ${formatDateLong(user.trialEndsAt)} で` : ""}終了しました。続けてお使いいただく場合は、担当者にご連絡ください。お試しの間に入れたデータは、そのまま引き継げます。`
              : `${user.companyName} さまのご利用は停止しています。再開をご希望の場合は、担当者にご連絡ください。`}
          </p>
          <p className="text-keep text-sm text-muted-foreground">データは削除していません。管理者の方は、下のボタンから全データを書き出せます。</p>
        </div>
        {user.role === "admin" && (
          <div className="flex flex-wrap gap-2">
            <a href="/api/export" className="inline-flex h-9 items-center gap-1.5 rounded-md border bg-card px-3 text-sm font-medium shadow-xs hover:bg-accent">
              <Download className="size-4" aria-hidden />
              全データを書き出す（CSV）
            </a>
            <a href="/api/export?pdf=1" className="inline-flex h-9 items-center gap-1.5 rounded-md border bg-card px-3 text-sm font-medium shadow-xs hover:bg-accent">
              <Download className="size-4" aria-hidden />
              発行済みの PDF も含める
            </a>
          </div>
        )}
        <form action={signOut}>
          <Button type="submit" variant="ghost"><LogOut aria-hidden />ログアウト</Button>
        </form>
      </div>
    </div>
  );
}
