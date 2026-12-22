import { describe, expect, it } from "vitest";
import { toCsv } from "@/lib/export/csv";
import { buildZip, crc32 } from "@/lib/export/zip";
import { accessState, generatePassword, trialEndsAt } from "@/lib/tenant/provision";
import { checkProductionEnv } from "../../scripts/deploy/production-env";

describe("お試しの期限と使える状態", () => {
  it("お試しは days 日後の日本時間 23:59:59 まで", () => {
    // 2026-12-22 17:47（日本時間）に作ると、2027-01-05 23:59:59（日本時間）まで
    const end = trialEndsAt(new Date("2026-12-22T08:47:00Z"), 14);
    expect(end.toISOString()).toBe("2027-01-05T14:59:59.000Z");
    // 日本時間で日付が変わった直後（UTC ではまだ前日）でも、日本の日付で数える
    expect(trialEndsAt(new Date("2026-12-22T15:30:00Z"), 14).toISOString()).toBe("2027-01-06T14:59:59.000Z");
  });
  it("期限を過ぎたお試し・停止は使えない。本契約は期限に関係なく使える", () => {
    const now = new Date("2027-01-05T15:00:00Z");
    expect(accessState("trial", new Date("2027-01-05T14:59:59Z"), now)).toBe("trial_ended");
    expect(accessState("trial", new Date("2027-01-05T15:00:01Z"), now)).toBe("ok");
    expect(accessState("trial", null, now)).toBe("trial_ended");
    expect(accessState("suspended", null, now)).toBe("suspended");
    expect(accessState("active", new Date("2000-01-01"), now)).toBe("ok");
  });
});

describe("初期パスワード", () => {
  it("16文字・見間違えやすい文字を含まない・毎回ちがう", () => {
    const list = Array.from({ length: 200 }, () => generatePassword());
    for (const p of list) {
      expect(p).toHaveLength(16);
      expect(p).not.toMatch(/[0O1lI]/);
    }
    expect(new Set(list).size).toBe(200);
  });
});

describe("公開環境の設定の確認", () => {
  const base = { DATABASE_URL: "postgres://x", CRON_SECRET: "x".repeat(16) };
  it("公開デモでは見本のパスワードが必要", () => {
    expect(checkProductionEnv(base)).toEqual([expect.stringContaining("SEED_LOGIN_PASSWORD")]);
  });
  it("お客さま用の本番（APP_MODE=service）では見本のパスワードはいらない", () => {
    expect(checkProductionEnv({ ...base, APP_MODE: "service" })).toEqual([]);
  });
  it("APP_MODE の書き間違いは止める", () => {
    expect(checkProductionEnv({ ...base, APP_MODE: "prod", SEED_LOGIN_PASSWORD: "a-long-password!" })).toEqual([expect.stringContaining("APP_MODE")]);
  });
});

describe("CSV", () => {
  it("BOM・CRLF・引用符と改行のエスケープ", () => {
    expect(toCsv(["a", "b"], [["x,y", 'say "hi"'], ["line1\nline2", null]])).toBe('\uFEFFa,b\r\n"x,y","say ""hi"""\r\n"line1\nline2",\r\n');
  });
  it("数式として実行される値は ' を付ける。負の数はそのまま", () => {
    expect(toCsv(["a"], [["=SUM(A1)"], ["-1200"], [-5], ["@cmd"]])).toBe("\uFEFFa\r\n'=SUM(A1)\r\n-1200\r\n-5\r\n'@cmd\r\n");
  });
});

describe("ZIP", () => {
  it("CRC-32 が標準の値と一致する", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
  it("中央ディレクトリと終端が正しい位置にある（日本語のファイル名も UTF-8 で入る）", () => {
    const zip = buildZip([{ name: "取引先.csv", data: "abc" }, { name: "PDF/a.pdf", data: new Uint8Array([1, 2, 3, 4]) }]);
    const view = new DataView(zip.buffer);
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    const centralOffset = view.getUint32(end + 16, true);
    expect(view.getUint32(centralOffset, true)).toBe(0x02014b50);
    const nameLen = view.getUint16(centralOffset + 28, true);
    expect(new TextDecoder().decode(zip.slice(centralOffset + 46, centralOffset + 46 + nameLen))).toBe("取引先.csv");
    expect(view.getUint16(centralOffset + 8, true) & 0x0800).toBe(0x0800);
  });
});
