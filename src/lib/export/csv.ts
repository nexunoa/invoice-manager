/**
 * CSV を作る（Excel でそのまま開けるよう、先頭に BOM を付けた UTF-8・改行は CRLF）。
 * 値の先頭が = + - @ のときは、Excel が数式として実行しないよう ' を前に付ける（CSV インジェクション対策）。
 * ただし数値（-1200 など）はそのまま。
 */
export type CsvValue = string | number | boolean | Date | null | undefined | object;

function cell(v: CsvValue): string {
  if (v === null || v === undefined) return "";
  let s: string;
  if (v instanceof Date) s = v.toISOString();
  else if (typeof v === "object") s = JSON.stringify(v);
  else s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: CsvValue[][]): string {
  return "\uFEFF" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
