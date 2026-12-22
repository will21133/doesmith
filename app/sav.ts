// Reader for SPSS data files: .sav (uncompressed and byte-compressed) and .zsav (zlib).
// Layout after the PSPP documentation of the system file format.
import { inflateSync } from 'node:zlib';
import { UserError } from '../core/model.ts';
import type { Column } from './importers.ts';

const bad = (d = '') => new UserError(`This SPSS file could not be read${d ? ` (${d})` : ''}. In SPSS, save it again or export it as .csv.`, `无法读取这个 SPSS 文件${d ? `（${d}）` : ''}。请在 SPSS 里重新保存，或导出为 .csv。`);

interface Var {
  short: string;
  width: number;
  missing: number[];
  range?: [number, number];
  /** Position among the 8-byte slots */
  slot: number;
  slots: number;
  labels?: Map<number, string>;
}

export function readSav(buf: Buffer): Column[] {
  const magic = buf.toString('latin1', 0, 4);
  if (magic !== '$FL2' && magic !== '$FL3') throw bad('not a .sav file');
  const le = [2, 3].includes(buf.readInt32LE(64));
  if (!le && ![2, 3].includes(buf.readInt32BE(64))) throw bad('unknown layout');
  const i32 = (o: number) => (le ? buf.readInt32LE(o) : buf.readInt32BE(o));
  const f64 = (b: Buffer, o: number) => (le ? b.readDoubleLE(o) : b.readDoubleBE(o));
  const compression = i32(72);
  const ncases = i32(80);
  const bias = f64(buf, 84);
  let at = 176;
  const vars: Var[] = [];
  let slots = 0;
  let encoding = 'windows-1252';
  let longNames = '';
  let codepage = 0;
  const veryLong = new Map<string, number>();
  let pendingLabels: { raw: Buffer; label: Buffer }[] = [];
  const valueLabels: { vars: number[]; labels: { raw: Buffer; label: Buffer }[] }[] = [];
  const rawNames: Buffer[] = [];
  for (let guard = 0; ; guard++) {
    if (at + 4 > buf.length || guard > 1e6) throw bad('truncated');
    const type = i32(at);
    at += 4;
    if (type === 2) {
      const width = i32(at);
      const hasLabel = i32(at + 4);
      const nMiss = i32(at + 8);
      const name = buf.subarray(at + 20, at + 28);
      at += 28;
      if (hasLabel) {
        const len = i32(at);
        at += 4 + Math.ceil(len / 4) * 4;
      }
      const missing: number[] = [];
      for (let k = 0; k < Math.abs(nMiss); k++) (missing.push(f64(buf, at)), (at += 8));
      if (width >= 0) {
        rawNames.push(name);
        const v: Var = { short: '', width, missing: width ? [] : nMiss < 0 ? missing.slice(2) : missing, slot: slots, slots: 1 };
        if (!width && nMiss < 0) v.range = [missing[0], missing[1]];
        vars.push(v);
      } else if (vars.length) vars[vars.length - 1].slots++;
      slots++;
    } else if (type === 3) {
      const n = i32(at);
      at += 4;
      pendingLabels = [];
      for (let k = 0; k < n; k++) {
        const raw = buf.subarray(at, at + 8);
        const len = buf[at + 8];
        pendingLabels.push({ raw, label: buf.subarray(at + 9, at + 9 + len) });
        at += 8 + Math.ceil((len + 1) / 8) * 8;
      }
    } else if (type === 4) {
      const n = i32(at);
      at += 4;
      valueLabels.push({ vars: Array.from({ length: n }, (_, k) => i32(at + 4 * k) - 1), labels: pendingLabels });
      at += 4 * n;
    } else if (type === 6) {
      at += 4 + 80 * i32(at);
    } else if (type === 7) {
      const sub = i32(at);
      const size = i32(at + 4);
      const count = i32(at + 8);
      const d = buf.subarray(at + 12, at + 12 + size * count);
      if (d.length < size * count) throw bad('truncated');
      if (sub === 3 && count >= 8) codepage = le ? d.readInt32LE(28) : d.readInt32BE(28);
      else if (sub === 13) longNames = d.toString('latin1');
      else if (sub === 14)
        for (const x of d.toString('latin1').split(/\0\t?|\t/)) {
          const [n, w] = x.split('=');
          if (n && Number(w)) veryLong.set(n.trim(), Number(w));
        }
      else if (sub === 20) encoding = d.toString('latin1').trim().toLowerCase();
      at += 12 + size * count;
    } else if (type === 999) {
      at += 4;
      break;
    } else throw bad(`record ${type}`);
  }
  if (encoding === 'windows-1252' && codepage) encoding = codepage === 65001 ? 'utf-8' : codepage === 936 ? 'gb18030' : codepage === 950 ? 'big5' : codepage === 932 ? 'shift_jis' : codepage === 949 ? 'euc-kr' : codepage > 1249 && codepage < 1259 ? `windows-${codepage}` : encoding;
  let dec: TextDecoder;
  try {
    dec = new TextDecoder(encoding === 'gbk' || encoding === 'gb2312' ? 'gb18030' : encoding);
  } catch {
    dec = new TextDecoder('windows-1252');
  }
  const text = (b: Buffer) => dec.decode(b).replace(/[\0 ]+$/, '');
  vars.forEach((v, i) => (v.short = text(rawNames[i]).trim()));
  const names = new Map<string, string>();
  for (const x of text(Buffer.from(longNames, 'latin1')).split('\t')) {
    const k = x.indexOf('=');
    if (k > 0) names.set(x.slice(0, k), x.slice(k + 1));
  }
  const bySlot = new Map(vars.map((v) => [v.slot, v]));
  for (const { vars: vs, labels } of valueLabels)
    for (const s of vs) {
      const v = bySlot.get(s);
      if (v && !v.width) v.labels = new Map(labels.map((l) => [f64(l.raw, 0), text(l.label)]));
    }

  // Data as a stream of 8-byte slots
  let src = buf.subarray(at);
  if (compression === 2) {
    const big = (o: number) => Number(le ? buf.readBigInt64LE(o) : buf.readBigInt64BE(o));
    const trailer = big(at + 8);
    const n = i32(trailer + 20);
    const parts: Buffer[] = [];
    for (let k = 0; k < n; k++) {
      const o = trailer + 24 + 24 * k;
      const c = big(o + 8);
      parts.push(inflateSync(buf.subarray(c, c + i32(o + 20))));
    }
    src = Buffer.concat(parts);
  }
  const SYSMIS = -Number.MAX_VALUE;
  const numbers: (number | null)[][] = [];
  const strings: Buffer[][] = [];
  // Per slot: numeric value or 8 raw bytes
  const slotVar = new Array<Var>(slots);
  for (const v of vars) for (let k = 0; k < v.slots; k++) slotVar[v.slot + k] = v;
  let pos = 0;
  let codes: number[] = [];
  const SPACES = Buffer.from('        ');
  const next = (isStr: boolean): number | Buffer | undefined => {
    if (!compression) {
      if (pos + 8 > src.length) return undefined;
      const b = src.subarray(pos, pos + 8);
      pos += 8;
      return isStr ? b : f64(b, 0);
    }
    for (;;) {
      if (!codes.length) {
        if (pos + 8 > src.length) return undefined;
        codes = [...src.subarray(pos, pos + 8)];
        pos += 8;
      }
      const c = codes.shift()!;
      if (c === 0) continue;
      if (c === 252) return undefined;
      if (c === 253) {
        if (pos + 8 > src.length) return undefined;
        const b = src.subarray(pos, pos + 8);
        pos += 8;
        return isStr ? b : f64(b, 0);
      }
      if (c === 254) return isStr ? SPACES : 0;
      if (c === 255) return isStr ? SPACES : SYSMIS;
      return isStr ? SPACES : c - bias;
    }
  };
  const max = ncases > 0 ? ncases : Infinity;
  outer: for (let r = 0; r < max; r++) {
    const row: (number | null)[] = new Array(slots).fill(null);
    const srow: Buffer[] = new Array(slots);
    for (let s = 0; s < slots; s++) {
      const v = slotVar[s];
      const x = next(v.width > 0);
      if (x === undefined) break outer;
      if (typeof x === 'number') row[s] = x <= SYSMIS || v.missing.includes(x) || (v.range && x >= v.range[0] && x <= v.range[1]) ? null : x;
      else srow[s] = x;
    }
    numbers.push(row);
    strings.push(srow);
  }
  if (!numbers.length) throw new UserError('The SPSS file has no rows of data.', '这个 SPSS 文件没有数据行。');
  // Strings longer than 255 bytes are stored as several variables of the same name stem; keep the first piece
  const skip = new Set<Var>();
  for (let i = 0; i < vars.length; i++) {
    const w = veryLong.get(vars[i].short);
    if (!w) continue;
    const pieces = Math.ceil(w / 252);
    for (let k = 1; k < pieces; k++) if (vars[i + k]) skip.add(vars[i + k]);
  }
  return vars
    .filter((v) => !skip.has(v))
    .map((v) => ({
      name: names.get(v.short) ?? v.short,
      values: v.width ? strings.map((s) => text(Buffer.concat(s.slice(v.slot, v.slot + v.slots))).trim() || null) : numbers.map((n) => { const x = n[v.slot]; return x !== null && v.labels?.has(x) ? v.labels.get(x)! : x; }),
    }));
}
