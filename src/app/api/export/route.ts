import { getCurrentUser } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { exportCompany } from "@/lib/export/company";
import { ZipWriter } from "@/lib/export/zip";
import { record, underLimit } from "@/lib/session";

export const runtime = "nodejs";
// PDF を含めると書類の数だけ PDF を作るため、時間に余裕を持たせる
export const maxDuration = 60;

/**
 * 会社の全データの書き出し（ZIP。管理者だけ）。?pdf=1 で発行済みの書類の PDF も入れる。
 * お試しが終わった・停止中の会社でも、管理者はここからデータを持ち帰れる（解約したときに全データをお返しするため）。
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "ログインしてください" }, { status: 401 });
  if (user.role !== "admin") return Response.json({ error: "全データの書き出しは管理者だけができます" }, { status: 403 });
  const bucket = `export:user:${user.userId}`;
  if (!(await underLimit(bucket, 10, 60))) {
    return Response.json({ error: "短時間に何度も書き出したため、しばらくお待ちください" }, { status: 429 });
  }
  await record(bucket);
  const pdf = new URL(request.url).searchParams.get("pdf") === "1";
  const now = new Date();
  // 少しずつ送る（Vercel の関数は、まとめて返す応答が 4.5MB までのため。PDF を含めると超える）
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        const zip = new ZipWriter(now);
        await asUser(user.userId, async (tx) => {
          for await (const entry of exportCompany(tx, user.companyId, { pdf })) controller.enqueue(zip.add(entry));
        });
        controller.enqueue(zip.finish());
        controller.close();
      } catch (e) {
        console.error(e);
        controller.error(e);
      }
    },
  });
  const stamp = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10).replaceAll("-", "");
  const name = `InvoiceManager_${user.companyName}_${stamp}.zip`.replace(/[\\/:*?"<>|\s]+/g, "_");
  return new Response(stream, {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="export.zip"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
