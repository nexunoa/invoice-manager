/**
 * ZIP ファイルを作る（圧縮なし＝格納のみ）。全データの書き出しで、CSV と PDF をまとめて1つのファイルにするため。
 * 外部のライブラリを増やさないよう、必要な形式（ローカルヘッダー・中央ディレクトリ・終端）だけを書く。
 * ファイル名は UTF-8（汎用フラグの bit 11）なので、日本語の名前も Windows・Mac の標準機能で開ける。
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export type ZipEntry = { name: string; data: Uint8Array | string };

/** DOS 形式の日時（ZIP のヘッダーに入れる。日本時間で記録する） */
function dosDateTime(date: Date): { time: number; date: number } {
  const jst = new Date(date.getTime() + 9 * 3600_000);
  return {
    time: (jst.getUTCHours() << 11) | (jst.getUTCMinutes() << 5) | Math.floor(jst.getUTCSeconds() / 2),
    date: ((jst.getUTCFullYear() - 1980) << 9) | ((jst.getUTCMonth() + 1) << 5) | jst.getUTCDate(),
  };
}

/**
 * 1ファイルずつ ZIP の形に書き出す（全部を作り終える前から少しずつ送れるようにする。
 * Vercel の関数は、一度に返す応答が 4.5MB までで、少しずつ送る応答にはその上限がないため）。
 */
export class ZipWriter {
  private centrals: Uint8Array[] = [];
  private offset = 0;
  private count = 0;
  private readonly time: number;
  private readonly date: number;
  private readonly enc = new TextEncoder();

  constructor(now = new Date()) {
    ({ time: this.time, date: this.date } = dosDateTime(now));
  }

  /** 1ファイル分（ローカルヘッダーと中身）を返す */
  add(entry: ZipEntry): Uint8Array {
    const name = this.enc.encode(entry.name);
    const data = typeof entry.data === "string" ? this.enc.encode(entry.data) : entry.data;
    const crc = crc32(data);
    if (this.offset + data.length + 30 + name.length >= 0xffffffff || this.count >= 0xffff) {
      throw new Error("書き出すデータが大きすぎます（4GB または 65535 ファイル以上）");
    }
    const out = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(out.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // 展開に必要なバージョン
    lv.setUint16(6, 0x0800, true); // ファイル名は UTF-8
    lv.setUint16(8, 0, true); // 格納（圧縮なし）
    lv.setUint16(10, this.time, true);
    lv.setUint16(12, this.date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    out.set(name, 30);
    out.set(data, 30 + name.length);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(12, this.time, true);
    cv.setUint16(14, this.date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, this.offset, true);
    central.set(name, 46);

    this.centrals.push(central);
    this.offset += out.length;
    this.count++;
    return out;
  }

  /** 最後に付ける中央ディレクトリと終端 */
  finish(): Uint8Array {
    const size = this.centrals.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(size + 22);
    let p = 0;
    for (const c of this.centrals) {
      out.set(c, p);
      p += c.length;
    }
    const ev = new DataView(out.buffer, size);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, this.count, true);
    ev.setUint16(10, this.count, true);
    ev.setUint32(12, size, true);
    ev.setUint32(16, this.offset, true);
    return out;
  }
}

/** ZIP をまとめて作る（小さいもの・テスト用） */
export function buildZip(entries: ZipEntry[], now = new Date()): Uint8Array {
  const w = new ZipWriter(now);
  const parts = [...entries.map((e) => w.add(e)), w.finish()];
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let p = 0;
  for (const x of parts) {
    out.set(x, p);
    p += x.length;
  }
  return out;
}
