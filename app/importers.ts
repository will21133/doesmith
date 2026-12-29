// Data files: .csv, .tsv, .txt, .xlsx and SPSS .sav / .zsav, as columns of numbers or labels.
import { extname } from 'node:path';
import { UserError } from '../core/model.ts';
import { parseXml, kids, type XmlNode } from '../core/xml.ts';
import { ZipReader } from './zip.ts';
import { readSav } from './sav.ts';

export interface Column {
  name: string;
  values: (number | string | null)[];
}

export const DATA_EXT = ['csv', 'tsv', 'txt', 'xlsx', 'sav', 'zsav'];

/**
 * Whether bytes that are no UTF-8 are Chinese (GB18030) rather than Western European (Windows-1252).
 * Chinese characters are pairs of high bytes, often several in a row; in European words a high byte mostly stands alone among ASCII letters.
 */
export function looksChinese(b: Uint8Array): boolean {
  const letter = (c: number | undefined) => c !== undefined && ((c >= 65 && c <= 90) || (c >= 97 && c <= 122));
  let chinese = 0;
  let western = 0;
  const n = Math.min(b.length, 200_000);
  for (let i = 0; i < n; i++) {
    if (b[i] < 0x80) continue;
    let j = i;
    while (j < b.length && b[j] >= 0x80) j++;
    const [x, y] = [b[i], b[i + 1]];
    const before = letter(b[i - 1]);
    const after = letter(b[j]);
    // Three and more in a row do not occur in European words
    if (j - i > 2) chinese += (j - i) >> 1;
    // One alone: é. Before a sign such as _ it may also be the first half of a rare Chinese character
    else if (j - i === 1) western += b[j] >= 0x40 && b[j] <= 0x7e && !after ? 0 : 1;
    // Two accented letters inside a word, a doubled one at its end, or "¡Él": HÄÄT, SÄÄ
    else if ((before && after) || ((before || after) && x === y) || (x === 0xa1 && after && [0xc1, 0xc9, 0xcd, 0xd3, 0xda].includes(y))) western++;
    // Punctuation, Greek and the 3755 common characters
    else if (y >= 0xa1 && ((x >= 0xa1 && x <= 0xa9) || (x >= 0xb0 && x <= 0xd7))) chinese++;
    // Rare characters next to a letter look like two accented letters: pää
    else if (before || after) western++;
    else chinese++;
    i = j;
  }
  // A tie speaks for Chinese: a column of European words gives far more single letters
  return chinese > 0 && chinese >= western && !new TextDecoder('gb18030').decode(b.subarray(0, n)).slice(0, -2).includes('\ufffd');
}

/** Decode text bytes: UTF-8 (with or without BOM), UTF-16 with a BOM, else GB18030 or Windows-1252. */
export function decodeText(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder(looksChinese(buf) ? 'gb18030' : 'windows-1252').decode(buf);
  }
}

export function parseDelimited(text: string): string[][] {
  const first = text.split('\n', 1)[0];
  const delim = [',', ';', '\t'].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') (cell += '"'), i++;
        else q = false;
      } else cell += c;
    } else if (c === '"' && cell === '') q = true;
    else if (c === delim) (row.push(cell), (cell = ''));
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) (row.push(cell), rows.push(row));
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

/** First sheet of an .xlsx as rows of text (shared and inline strings, numbers). */
export function xlsxRows(buf: Buffer): string[][] {
  const z = new ZipReader(buf, 'Excel file');
  const shared = (() => {
    const x = z.text('xl/sharedStrings.xml');
    if (!x) return [];
    return kids(parseXml(x).children[0], 'si').map((si) => {
      let s = '';
      const walk = (n: XmlNode) => {
        for (const c of n.children) {
          if (c.local === 't') s += c.text;
          else if (c.local !== 'rPh') walk(c);
        }
      };
      walk(si);
      return s;
    });
  })();
  // First sheet in workbook order
  const wb = parseXml(z.text('xl/workbook.xml') ?? '');
  const rels = parseXml(z.text('xl/_rels/workbook.xml.rels') ?? '');
  const sheet = (() => {
    const find = (n: XmlNode, l: string): XmlNode | undefined => n.children.find((c) => c.local === l) ?? n.children.map((c) => find(c, l)).find(Boolean);
    const s = find(wb, 'sheet');
    const rid = s ? Object.entries(s.attrs).find(([k]) => k.endsWith(':id'))?.[1] : undefined;
    const relRoot = rels.children[0];
    const target = relRoot?.children.find((r) => r.attrs.Id === rid)?.attrs.Target;
    return target ? 'xl/' + target.replace(/^\/?xl\//, '').replace(/^\//, '') : 'xl/worksheets/sheet1.xml';
  })();
  const xml = z.text(sheet);
  if (!xml) throw new UserError('The Excel file has no sheet.', 'Excel 文件里没有工作表。');
  const rows: string[][] = [];
  const colIdx = (ref: string) => {
    const m = ref.match(/^[A-Z]+/);
    let n = 0;
    for (const ch of m ? m[0] : 'A') n = n * 26 + ch.charCodeAt(0) - 64;
    return n - 1;
  };
  const find = (n: XmlNode, l: string): XmlNode | undefined => n.children.find((c) => c.local === l) ?? n.children.map((c) => find(c, l)).find(Boolean);
  const data = find(parseXml(xml), 'sheetData');
  for (const r of kids(data, 'row')) {
    const row: string[] = [];
    for (const c of kids(r, 'c')) {
      const i = c.attrs.r ? colIdx(c.attrs.r) : row.length;
      const t = c.attrs.t;
      const v = c.children.find((x) => x.local === 'v')?.text ?? '';
      let val = v;
      if (t === 's') val = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') val = (() => {
        let s = '';
        const walk = (n: XmlNode) => n.children.forEach((x) => (x.local === 't' ? (s += x.text) : walk(x)));
        walk(c);
        return s;
      })();
      else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
      while (row.length < i) row.push('');
      row[i] = val;
    }
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ''));
}

/** Whether a comma inside a number groups thousands in this file */
export const groupsThousands = (name: string, rows: string[][], buf: Buffer) => /\.xlsx$/i.test(name) || (/\.(csv|txt|dat)$/i.test(name) && rows[0]?.length > 1 && !/[;\t]/.test(decodeText(buf.subarray(0, 4000)).split('\n', 1)[0]));

export function tableRows(name: string, buf: Buffer): string[][] {
  const ext = extname(name).slice(1).toLowerCase();
  if (ext === 'xlsx') return xlsxRows(buf);
  if (ext === 'xls') throw new UserError('Old Excel files (.xls) are not supported. Save the file as .xlsx or .csv.', '不支持旧版 Excel 文件（.xls），请另存为 .xlsx 或 .csv。');
  if (ext === 'csv' || ext === 'tsv' || ext === 'txt' || ext === 'dat') return parseDelimited(decodeText(buf));
  throw new UserError('Data files can be .csv, .tsv, .txt, .xlsx or SPSS .sav.', '数据文件可以是 .csv、.tsv、.txt、.xlsx 或 SPSS .sav。');
}

const MISSING = new Set(['', '.', 'na', 'n/a', 'nan', 'null', '#null!', '#n/a', 'none', '-', '缺失']);
const toNumber = (s: string): number | null => {
  const t = s.trim();
  if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)) return null;
  return Number(t);
};

const GROUPS = /^\s*-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?\s*$/;
/** 1,200 can mean 1200 or 1.2. `english`: the file separates its cells with commas (or is Excel), so a comma inside a number groups thousands. */
function commaMeans(filled: string[], english: boolean): 'thousands' | 'decimal' | null {
  const c = filled.filter((x) => x.includes(','));
  if (!c.length) return null;
  const plain = filled.filter((x) => !x.includes(','));
  if (c.every((x) => GROUPS.test(x)) && plain.every((x) => /^\s*-?\d*\.?\d+\s*$/.test(x))) {
    // 1,234,567 or 1,200.50 settle it; so do whole numbers of three digits beside them (900 and 1,200)
    if (english || c.some((x) => /,.*,|\./.test(x)) || plain.some((x) => /^\s*-?\d{3}\s*$/.test(x))) return 'thousands';
  }
  return filled.every((x) => /^\s*-?\d+(,\d+)?\s*$/.test(x)) ? 'decimal' : null;
}

/** Rows with a header to columns; numbers are recognised per column. */
export function columnsOf(rows: string[][], english = false): Column[] {
  if (rows.length < 2) throw new UserError('The file needs a header row with variable names and at least one row of data.', '文件需要一行变量名作为表头，以及至少一行数据。');
  const head = rows[0].map((h) => String(h ?? '').trim());
  if (head.length > 1 && head.every((h) => toNumber(h) !== null)) throw new UserError('The first row must contain variable names, but it contains numbers.', '第一行应该是变量名，但现在是数字。');
  const used = new Set<string>();
  const out: Column[] = [];
  const width = Math.max(...rows.slice(0, 200).map((r) => r.length));
  for (let j = 0; j < Math.max(head.length, Math.min(width, head.length)); j++) {
    const cells = rows.slice(1).map((r) => String(r[j] ?? ''));
    if (!head[j] && cells.every((c) => !c.trim())) continue;
    let name = head[j] || `V${j + 1}`;
    for (let k = 2; used.has(name); k++) name = `${head[j] || `V${j + 1}`}_${k}`;
    used.add(name);
    const filled = cells.filter((c) => !MISSING.has(c.trim().toLowerCase()));
    const comma = commaMeans(filled, english);
    const plain = (c: string) => (comma === 'decimal' ? c.replace(',', '.') : comma === 'thousands' ? c.replace(/,/g, '') : c);
    const nums = filled.map((c) => toNumber(plain(c)));
    const numeric = nums.every((v) => v !== null);
    out.push({
      name,
      values: cells.map((c) => {
        if (MISSING.has(c.trim().toLowerCase())) return null;
        return numeric ? toNumber(plain(c)) : c.trim();
      }),
    });
  }
  if (!out.length) throw new UserError('The file has no columns with data.', '文件里没有含数据的列。');
  return out;
}

/** Columns of a data file: .csv, .tsv, .txt, .xlsx, .sav */
export function importTable(name: string, buf: Buffer): Column[] {
  const ext = extname(name).slice(1).toLowerCase();
  return ext === 'sav' || ext === 'zsav' ? readSav(buf) : ((rows) => columnsOf(rows, groupsThousands(name, rows, buf)))(tableRows(name, buf));
}
