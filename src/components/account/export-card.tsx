import { Download } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** 全データの書き出し（管理者だけ。ZIP をダウンロードする） */
export function ExportCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">全データの書き出し</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        <p className="text-keep mb-1 w-full text-sm text-muted-foreground">
          取引先・品目・書類・明細・入金・履歴を、Excel で開ける CSV にして ZIP でダウンロードします。解約するときや、手元に控えを残すときに使ってください。
        </p>
        <a
          href="/api/export"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-card px-3 text-sm font-medium shadow-xs hover:bg-accent"
        >
          <Download className="size-4" aria-hidden />
          CSV を書き出す
        </a>
        <a
          href="/api/export?pdf=1"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-card px-3 text-sm font-medium shadow-xs hover:bg-accent"
        >
          <Download className="size-4" aria-hidden />
          発行済みの PDF も含める
        </a>
        <p className="w-full text-xs text-muted-foreground">PDF を含めると、書類の数によっては1分ほどかかります。</p>
      </CardContent>
    </Card>
  );
}
