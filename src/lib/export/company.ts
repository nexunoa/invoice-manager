import "server-only";
/**
 * 会社の全データの書き出し（解約するとき・手元に控えを残したいとき）。
 * ログイン中の管理者の権限（RLS）で読むので、ほかの会社のデータは入らない。
 * CSV は Excel で開ける形（日本語の見出し・BOM 付き UTF-8）。発行済みの書類の PDF も入れられる
 * （発行した時点の宛先・発行元で作り直す。画面の「PDF」と同じもの）。
 */
import { db, type Tx } from "@/lib/db";
import { EVENT_LABEL, KIND_LABEL, PAYMENT_METHOD_LABEL, ROLE_LABEL, STATUS_LABEL, type AppRole, type DocKind, type DocStatus, type PaymentMethod } from "@/lib/domain/labels";
import { loadPaper, loadReceipt } from "@/lib/pdf/load";
import { renderDocumentPdf, renderReceiptPdf } from "@/lib/pdf/render";
import { toCsv } from "./csv";
import type { ZipEntry } from "./zip";

type Row = Record<string, unknown>;
const v = (r: Row, k: string) => r[k] as never;

function safeName(s: string): string {
  return s.replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 60);
}

/** 書き出すファイルを1つずつ返す（PDF は1枚ずつ作って渡し、全部をメモリに持たない） */
export async function* exportCompany(tx: Tx, companyId: string, opts: { pdf: boolean }): AsyncGenerator<ZipEntry> {
  yield readme(opts.pdf);
  const files: ZipEntry[] = [];

  const [settings] = await tx<Row[]>`select c.name company_name, s.* from company_settings s join companies c on c.id = s.company_id`;
  const settingLabels: [string, string][] = [
    ["company_name", "会社名（画面の表示）"], ["legal_name", "正式な会社名"], ["postal_code", "郵便番号"], ["address", "住所"],
    ["phone", "電話"], ["email", "メール"], ["registration_number", "登録番号"], ["bank_account", "振込先"],
    ["rounding", "消費税の端数処理"], ["approval_threshold", "承認が必要な金額"], ["quote_valid_days", "見積の有効日数"],
    ["invoice_prefix", "請求書番号の頭文字"], ["quote_prefix", "見積書番号の頭文字"], ["receipt_prefix", "領収書番号の頭文字"],
    ["default_invoice_notes", "請求書の備考（既定）"], ["default_quote_notes", "見積書の備考（既定）"], ["show_seal", "角印を表示"], ["seal_text", "角印の文字"],
  ];
  files.push({ name: "会社の設定.csv", data: toCsv(["項目", "値"], settingLabels.map(([k, label]) => [label, v(settings, k)])) });

  // 社員（メールアドレスは auth.users にあり、アプリのロールでは読めないので、所有者の接続で同じ会社の分だけ読む）
  const members = await tx<{ id: string; display_name: string; title: string | null; role: AppRole; created_at: Date }[]>`
    select id, display_name, title, role, created_at from profiles order by created_at`;
  const emails = new Map(
    (await db()<{ id: string; email: string | null; active: boolean }[]>`
      select u.id, u.email, u.encrypted_password is not null active
        from auth.users u join public.profiles p on p.id = u.id where p.company_id = ${companyId}`).map((r) => [r.id, r]),
  );
  const nameOf = new Map(members.map((m) => [m.id, m.display_name]));
  const who = (id: unknown) => (typeof id === "string" ? nameOf.get(id) ?? "" : "");
  files.push({
    name: "社員.csv",
    data: toCsv(["名前", "役職", "権限", "メールアドレス", "ログイン", "登録日時"],
      members.map((m) => [m.display_name, m.title, ROLE_LABEL[m.role], emails.get(m.id)?.email, emails.get(m.id)?.active ? "可" : "停止", m.created_at])),
  });

  const clients = await tx<Row[]>`select * from clients order by code`;
  const clientCode = new Map(clients.map((c) => [c.id as string, c.code as string]));
  files.push({
    name: "取引先.csv",
    data: toCsv(
      ["コード", "名前", "敬称", "部署", "担当者", "メール", "電話", "郵便番号", "住所", "締め日（0=月末）", "支払月（0=当月,1=翌月）", "支払日（0=月末）", "メモ", "アーカイブ日時", "ID"],
      clients.map((c) => [c.code, c.name, c.honorific, c.department, c.contact_name, c.email, c.phone, c.postal_code, c.address, c.closing_day, c.pay_month_offset, c.pay_day, c.notes, c.archived_at, c.id].map((x) => x as never)),
    ),
  });

  const items = await tx<Row[]>`select * from items order by code`;
  files.push({
    name: "品目.csv",
    data: toCsv(["コード", "品名", "単位", "単価（税抜）", "税率", "説明", "アーカイブ日時", "ID"],
      items.map((i) => [i.code, i.name, i.unit, i.unit_price, i.tax_rate, i.description, i.archived_at, i.id].map((x) => x as never))),
  });

  const docs = await tx<Row[]>`select * from documents order by kind, issue_date nulls last, number nulls last, created_at`;
  const docNumber = new Map(docs.map((d) => [d.id as string, (d.number as string | null) ?? ""]));
  files.push({
    name: "書類（見積書・請求書）.csv",
    data: toCsv(
      ["種類", "番号", "状態", "取引先コード", "件名", "発行日", "支払期限", "有効期限", "小計（税抜）", "10%対象", "10%消費税", "8%対象", "8%消費税", "0%対象", "消費税合計", "合計（税込）", "入金済み", "最終入金日", "備考", "作成者", "承認者", "承認日時", "発行者", "発行日時", "送付日時", "取り消し日時", "取り消し理由", "元の書類の番号", "作成日時", "ID"],
      docs.map((d) => [
        KIND_LABEL[d.kind as DocKind], d.number, STATUS_LABEL[d.status as DocStatus], clientCode.get(d.client_id as string), d.title, d.issue_date, d.due_date, d.valid_until,
        d.subtotal, d.taxable_10, d.tax_10, d.taxable_8, d.tax_8, d.taxable_0, d.tax_total, d.total, d.paid_amount, d.last_paid_on, d.notes,
        who(d.created_by), who(d.approved_by), d.approved_at, who(d.issued_by), d.issued_at, d.sent_at, d.voided_at, d.void_reason,
        d.source_id ? docNumber.get(d.source_id as string) : "", d.created_at, d.id,
      ].map((x) => x as never)),
    ),
  });

  const lines = await tx<Row[]>`
    select l.*, d.kind, d.number from document_lines l join documents d on d.id = l.document_id
     order by d.kind, d.number nulls last, d.created_at, l.position`;
  files.push({
    name: "書類の明細.csv",
    data: toCsv(["種類", "書類の番号", "行", "品名", "数量", "単位", "単価（税抜）", "税率", "金額（税抜）", "書類のID"],
      lines.map((l) => [KIND_LABEL[l.kind as DocKind], l.number, l.position, l.description, l.quantity, l.unit, l.unit_price, l.tax_rate, l.amount, l.document_id].map((x) => x as never))),
  });

  const payments = await tx<Row[]>`select * from payments order by paid_on, created_at`;
  files.push({
    name: "入金.csv",
    data: toCsv(["請求書の番号", "入金日", "金額", "方法", "メモ", "領収書の番号", "領収書の発行日時", "記録した人", "ID"],
      payments.map((p) => [docNumber.get(p.invoice_id as string), p.paid_on, p.amount, PAYMENT_METHOD_LABEL[p.method as PaymentMethod], p.note, p.receipt_number, p.receipt_issued_at, who(p.created_by), p.id].map((x) => x as never))),
  });

  const events = await tx<Row[]>`
    select e.*, d.kind, d.number from document_events e join documents d on d.id = e.document_id order by e.id`;
  files.push({
    name: "書類の履歴.csv",
    data: toCsv(["種類", "書類の番号", "操作", "した人", "コメント", "日時", "書類のID"],
      events.map((e) => [KIND_LABEL[e.kind as DocKind], e.number, EVENT_LABEL[e.action as string] ?? e.action, who(e.actor), e.comment, e.created_at, e.document_id].map((x) => x as never))),
  });

  const recurring = await tx<Row[]>`select * from recurring_templates order by created_at`;
  files.push({
    name: "定期請求.csv",
    data: toCsv(["取引先コード", "件名", "間隔（か月）", "発行日（0=月末）", "次の発行日", "有効", "明細（JSON）", "備考", "ID"],
      recurring.map((r) => [clientCode.get(r.client_id as string), r.title, r.interval_months, r.issue_day, r.next_issue_on, r.active ? "はい" : "いいえ", r.lines, r.notes, r.id].map((x) => x as never))),
  });

  yield* files;

  if (opts.pdf) {
    for (const d of docs) {
      if (!d.number || !["issued", "accepted", "void"].includes(d.status as string)) continue;
      const paper = await loadPaper(tx, d.id as string);
      if (!paper) continue;
      const year = String(d.issue_date ?? "").slice(0, 4) || "日付なし";
      yield { name: `PDF/${KIND_LABEL[d.kind as DocKind]}/${year}/${safeName(`${d.number}_${paper.client.name}`)}.pdf`, data: await renderDocumentPdf(paper) };
    }
    for (const p of payments) {
      if (!p.receipt_number) continue;
      const receipt = await loadReceipt(tx, p.id as string);
      if (!receipt) continue;
      yield { name: `PDF/領収書/${String(p.paid_on).slice(0, 4)}/${safeName(`${p.receipt_number}_${receipt.client.name}`)}.pdf`, data: await renderReceiptPdf(receipt) };
    }
  }
}

function readme(pdf: boolean): ZipEntry {
  return {
    name: "はじめにお読みください.txt",
    data: [
      "Invoice Manager の全データの書き出しです。",
      "",
      "・CSV は Excel でそのまま開けます（文字コードは BOM 付き UTF-8）。",
      "・金額はすべて円。単価・小計は税抜き、合計は税込みです。",
      "・書類どうし・明細・入金は「書類の番号」または「ID」でつながっています。",
      pdf
        ? "・PDF フォルダには、発行済み（取り消しを含む）の見積書・請求書と、発行した領収書が入っています。発行した時点の宛先・発行元で作り直したものです。"
        : "・発行済みの書類の PDF は、「PDF も含める」を選んで書き出すと入ります。",
      "・請求書などの取引の記録は、法律（法人税法・電子帳簿保存法など）で原則7年間の保存が必要です。解約後もこのファイルを保管してください。",
      "",
    ].join("\r\n"),
  };
}
