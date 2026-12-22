import { Clock } from "lucide-react";
import { formatDateLong } from "@/lib/format";

/** お試し中の会社に、終わる日を常に知らせる（終わるとデータは残したまま画面が使えなくなる） */
export function TrialBanner({ endsAt, now }: { endsAt: Date; now: Date }) {
  const days = Math.max(0, Math.floor((endsAt.getTime() - now.getTime()) / 86_400_000));
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-info-soft px-4 py-2 text-xs text-info-strong sm:px-6" role="note">
      <span className="flex items-center gap-1.5 font-semibold">
        <Clock className="size-3.5" aria-hidden />
        無料お試し中
      </span>
      <span className="text-keep">
        {formatDateLong(endsAt)}まで（{days === 0 ? "今日が最終日" : `あと${days}日`}）。続けてお使いいただく場合は、担当者にご連絡ください。お試しの間に入れたデータは、そのまま引き継げます。
      </span>
    </div>
  );
}
