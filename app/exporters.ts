// Files for the researcher: run sheet, tables in Word and Excel, report text, an R script.
import { APP_VERSION, FILE_EXT, UserError, type Project, type Response } from '../core/model.ts';
import { coefTable, designName, equations, factorTable, methodsText, residualTable, optimumTable, resultText, confirmationText, rScript, runTable, tables, type Table } from '../core/report.ts';
import { fitResponse } from '../core/regress.ts';
import { escapeXml } from '../core/xml.ts';
import { zip } from './zip.ts';

type Lang = 'en' | 'zh';
const L = (lang: Lang, en: string, zh: string) => (lang === 'zh' ? zh : en);

// ---------- Excel ----------

export type CellValue = string | number | null;
export interface Sheet {
  name: string;
  rows: CellValue[][];
  /** Rows (0-based) to make bold, besides the first. */
  bold?: number[];
  widths?: number[];
}

function colName(i: number): string {
  let s = '';
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

export function writeXlsx(sheets: Sheet[]): Buffer {
  const used = new Set<string>();
  const names = sheets.map((s) => {
    let n = (s.name.replace(/[\\/?*[\]:]/g, ' ').trim() || 'Sheet').slice(0, 31);
    for (let k = 2; used.has(n.toLowerCase()); k++) n = `${n.slice(0, 27)} (${k})`;
    used.add(n.toLowerCase());
    return n;
  });
  const sheetXml = (s: Sheet) => {
    const bold = new Set([0, ...(s.bold ?? [])]);
    const rows = s.rows.map((r, ri) => {
      const cells = r
        .map((v, ci) => {
          if (v === null || v === '') return '';
          const ref = `${colName(ci)}${ri + 1}`;
          const st = bold.has(ri) ? ' s="1"' : ' s="2"';
          if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${bold.has(ri) ? ' s="1"' : ''}><v>${v}</v></c>`;
          return `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${escapeXml(String(v).slice(0, 32000))}</t></is></c>`;
        })
        .join('');
      return `<row r="${ri + 1}">${cells}</row>`;
    });
    const ncol = Math.max(1, ...s.rows.map((r) => r.length));
    const widths = Array.from({ length: ncol }, (_, i) => {
      const w = s.widths?.[i] ?? Math.min(60, Math.max(8, ...s.rows.slice(0, 200).map((r) => String(r[i] ?? '').length + 2)));
      return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`;
    });
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.join('')}</cols><sheetData>${rows.join('')}</sheetData></worksheet>`;
  };
  const files: { name: string; data: string }[] = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${escapeXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    {
      name: 'xl/styles.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ];
  return zip(files);
}

// ---------- Word ----------

export type Block =
  | { kind: 'title' | 'h1' | 'h2' | 'p' | 'note'; text: string }
  | { kind: 'quote'; text: string; source: string }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'image'; data: Buffer; w: number; h: number };

export function writeDocx(blocks: Block[], lang: Lang): Buffer {
  const images: Buffer[] = [];
  const run = (t: string, props = '') =>
    t
      .split('\n')
      .map((line, i) => `${i ? '<w:r><w:br/></w:r>' : ''}<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`)
      .join('');
  const para = (style: string, inner: string) => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${inner}</w:p>`;
  const body = blocks
    .map((b) => {
      if (b.kind === 'title') return para('Title', run(b.text));
      if (b.kind === 'h1') return para('Heading1', run(b.text));
      if (b.kind === 'h2') return para('Heading2', run(b.text));
      if (b.kind === 'note') return para('Note', run(b.text));
      if (b.kind === 'p') return para('Normal', run(b.text));
      if (b.kind === 'quote') return para('Quote', run(b.text)) + para('Source', run(b.source));
      if (b.kind === 'image') {
        // At most the text width (16 cm)
        const k = Math.min(1, 16 / ((b.w * 2.54) / 96));
        const cx = Math.round(b.w * k * 9525);
        const cy = Math.round(b.h * k * 9525);
        images.push(b.data);
        const id = images.length;
        return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Diagram ${id}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="diagram${id}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImg${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
      }
      if (b.kind !== 'table') return '';
      // Three-line table
      const cols = Math.max(1, ...b.rows.map((r) => r.length));
      const chars = (t: string) => [...t].reduce((n, ch) => n + (ch > '\u2fff' ? 2 : 1), 0);
      const col = Array.from({ length: cols }, (_, c) => b.rows.map((r) => r[c] ?? ''));
      const full = col.map((v) => Math.max(3, ...v.map((t) => Math.min(34, chars(t)))) * 100 + 150);
      // No number or word may break: the longest piece without a space sets the least width
      const least = col.map((v, c) => Math.min(full[c], Math.max(3, ...v.flatMap((t) => t.split(/[ \u2009]/).map((x) => Math.min(26, chars(x))))) * 98 + 130));
      const sum = (v: number[]) => v.reduce((x, y) => x + y, 0);
      const PAGE = 9070;
      const room = PAGE - sum(least);
      const tight = sum(full) > PAGE && room < 0;
      const w = (sum(full) <= PAGE ? full.map((n) => n * Math.min(1.5, PAGE / sum(full))) : tight ? least.map((n) => (n * PAGE) / sum(least)) : least.map((n, c) => n + ((full[c] - n) * room) / (sum(full) - sum(least)))).map(Math.round);
      // Very wide tables in smaller type
      const size = tight ? Math.max(11, Math.round((17 * PAGE) / sum(least))) : 17;
      const line = (side: string) => `<w:${side} w:val="single" w:sz="8" w:space="0" w:color="222222"/>`;
      const isNum = Array.from({ length: cols }, (_, c) => c > 0 && b.rows.slice(1).every((r) => !r[c] || /^[−<>.\d[\s–]/.test(r[c])));
      return `<w:tbl><w:tblPr><w:tblW w:w="${w.reduce((x, y) => x + y, 0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="50" w:type="dxa"/><w:right w:w="50" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${w.map((x) => `<w:gridCol w:w="${x}"/>`).join('')}</w:tblGrid>${b.rows
        .map(
          (r, ri) =>
            `<w:tr><w:trPr><w:cantSplit/>${ri === 0 ? '<w:tblHeader/>' : ''}</w:trPr>${w
              .map((x, ci) => `<w:tc><w:tcPr><w:tcW w:w="${x}" w:type="dxa"/><w:tcBorders>${ri === 0 ? line('top') + line('bottom') : ri === b.rows.length - 1 ? line('bottom') : ''}</w:tcBorders></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20" w:line="240" w:lineRule="auto"/>${isNum[ci] ? '<w:jc w:val="right"/>' : ''}</w:pPr>${run(r[ci] ?? '', `${ri === 0 ? '<w:b/>' : ''}<w:sz w:val="${size}"/>`)}</w:p></w:tc>`)
              .join('')}</w:tr>`,
        )
        .join('')}</w:tbl><w:p><w:pPr><w:spacing w:after="60"/></w:pPr></w:p>`;
    })
    .join('');
  const font = lang === 'zh' ? '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="PingFang SC"/>' : '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei"/>';
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr>${font}<w:sz w:val="22"/><w:lang w:val="${lang === 'zh' ? 'zh-CN' : 'en-GB'}" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="25"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:ind w:left="567"/><w:spacing w:after="40"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Source"><w:name w:val="Quote source"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="567"/><w:spacing w:after="200"/></w:pPr><w:rPr><w:color w:val="666666"/><w:sz w:val="18"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Note"><w:name w:val="Note"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="555555"/><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="Grid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="BFBFBF"/><w:left w:val="single" w:sz="4" w:color="BFBFBF"/><w:bottom w:val="single" w:sz="4" w:color="BFBFBF"/><w:right w:val="single" w:sz="4" w:color="BFBFBF"/><w:insideH w:val="single" w:sz="4" w:color="BFBFBF"/><w:insideV w:val="single" w:sz="4" w:color="BFBFBF"/></w:tblBorders><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;
  return zip([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    },
    {
      name: 'word/_rels/document.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${images.map((_, i) => `<Relationship Id="rIdImg${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/diagram${i + 1}.png"/>`).join('')}</Relationships>`,
    },
    ...images.map((data, i) => ({ name: `word/media/diagram${i + 1}.png`, data })),
    { name: 'word/styles.xml', data: styles },
    {
      name: 'word/document.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1418" w:right="1418" w:bottom="1418" w:left="1418" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    },
  ]);
}

// ---------- One entry point for the interface and the MCP server ----------

export type ExportKind = 'runsheet-xlsx' | 'runsheet-docx' | 'docx' | 'xlsx' | 'csv' | 'r' | 'project';
export const EXPORT_KINDS: ExportKind[] = ['runsheet-xlsx', 'runsheet-docx', 'docx', 'xlsx', 'csv', 'r', 'project'];

export interface ExportInput {
  lang: Lang;
  /** Figures for the Word report: title and PNG */
  figures?: { title: string; data: Buffer; w: number; h: number }[];
}

/** Local date, not UTC */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const cell = (s: string): CellValue => {
  const t = s.replace('−', '-');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : s;
};
const sheet = (t: Table): Sheet => ({ name: t.sheet ?? t.title.replace(/[:：]\s*/, ' '), rows: [...t.rows.map((r, i) => (i ? r.map(cell) : r)), ...(t.note ? [[], [t.note]] : [])] });
const hasResults = (r: Response) => Object.values(r.values).filter((v) => v !== null).length > 1;

export function makeExport(p: Project, kind: ExportKind, o: ExportInput): { fileName: string; data: Buffer | string } {
  const { lang } = o;
  const stamp = L(lang, `DOEsmith ${APP_VERSION}, ${today()}`, `DOEsmith ${APP_VERSION}，${today()}`);
  if (kind !== 'project' && !p.runs.length) throw new UserError('Create a design first.', '请先生成设计。');
  const runs = runTable(p, lang);
  const blank = runTable(p, lang, { note: true });
  const held = p.constants ? L(lang, `Keep the same in all runs: ${p.constants}`, `所有试验保持不变：${p.constants}`) : '';
  const done = p.responses.filter(hasResults);
  if ((kind === 'docx' || kind === 'xlsx') && !done.length) throw new UserError('Enter results first, or export the run sheet.', '请先填写结果，或导出试验记录表。');
  switch (kind) {
    case 'runsheet-xlsx':
      return { fileName: `${p.name} ${L(lang, 'run sheet', '试验记录表')}.xlsx`, data: writeXlsx([{ ...sheet({ ...blank, note: [held, blank.note].filter(Boolean).join('. ') || undefined }), widths: blank.rows[0].map((h, i) => (i === blank.rows[0].length - 1 ? 30 : Math.max(9, Math.min(26, [...h].length + 4)))) }, sheet({ ...factorTable(p, lang), ...(held ? { note: held } : {}) })]) };
    case 'runsheet-docx':
      return { fileName: `${p.name} ${L(lang, 'run sheet', '试验记录表')}.docx`, data: writeDocx([{ kind: 'title', text: p.name }, { kind: 'note', text: `${designName(p, lang)} · ${stamp}` }, { kind: 'p', text: L(lang, 'Date: ____________     Done by: ____________', '日期：____________     操作者：____________') }, ...(held ? [{ kind: 'p' as const, text: held }] : []), { kind: 'table', rows: factorTable(p, lang).rows }, { kind: 'h2', text: blank.title }, { kind: 'table', rows: blank.rows }, { kind: 'p', text: L(lang, 'Do the runs in this order. The random order protects against drifts over time.', '请按这个次序做试验。随机次序可以避免时间漂移的影响。') }], lang) };
    case 'docx': {
      const blocks: Block[] = [{ kind: 'title', text: p.name }, { kind: 'note', text: stamp }];
      let nt = 0;
      const add = (t: Table) => {
        blocks.push({ kind: 'h2', text: `${L(lang, 'Table', '表')} ${++nt}. ${t.title}` }, { kind: 'table', rows: t.rows });
        if (t.note) blocks.push({ kind: 'note', text: t.note });
      };
      blocks.push({ kind: 'p', text: methodsText(p, lang) });
      for (const r of done) blocks.push({ kind: 'p', text: resultText(p, r, lang) });
      const conf = confirmationText(p, lang);
      if (conf) blocks.push({ kind: 'p', text: conf });
      add(factorTable(p, lang));
      add(runs);
      for (const r of done) {
        blocks.push({ kind: 'h1', text: r.unit ? `${r.name} (${r.unit})` : r.name });
        tables(p, r, lang).forEach(add);
        const e = equations(p, r, fitResponse(p, r));
        blocks.push({ kind: 'h2', text: L(lang, 'Equations', '回归方程') }, { kind: 'p', text: `${L(lang, 'Coded units', '编码')}: ${e.coded}` });
        for (const a of e.actual) blocks.push({ kind: 'p', text: `${L(lang, 'Real units', '实际单位')}${a.when ? ` (${a.when})` : ''}: ${a.text}` });
      }
      const opt = optimumTable(p, lang);
      if (opt) add(opt);
      (o.figures ?? []).forEach((f, i) => blocks.push({ kind: 'image', data: f.data, w: f.w, h: f.h }, { kind: 'note', text: `${L(lang, 'Figure', '图')} ${i + 1}. ${f.title}` }));
      return { fileName: `${p.name} ${L(lang, 'report', '报告')}.docx`, data: writeDocx(blocks, lang) };
    }
    case 'xlsx': {
      const opt = optimumTable(p, lang);
      const list: Sheet[] = [sheet(runs), sheet(factorTable(p, lang))];
      for (const r of done) for (const t of [...tables(p, r, lang), residualTable(r, fitResponse(p, r), lang)]) list.push(sheet({ ...t, sheet: `${(t.sheet ?? t.title).slice(0, 30 - Math.min(14, r.name.length))} ${r.name}` }));
      if (opt) list.push(sheet(opt));
      return { fileName: `${p.name} ${L(lang, 'results', '结果')}.xlsx`, data: writeXlsx(list) };
    }
    case 'csv': {
      const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
      return { fileName: `${p.name}.csv`, data: '\uFEFF' + runs.rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n' };
    }
    case 'r':
      return { fileName: `${p.name}.R`, data: rScript(p) };
    case 'project':
      return { fileName: `${p.name}${FILE_EXT}`, data: JSON.stringify(p) };
  }
}
void coefTable;
