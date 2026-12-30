// Interface strings. English and Simplified Chinese.
import { useSyncExternalStore } from 'react';

export type Lang = 'en' | 'zh';

const en = {
  aiExample1: '"I want to maximise the strength of a 3D-printed part. I can vary nozzle temperature 200–230 °C, layer height 0.1–0.3 mm and speed 40–80 mm/s, and I can print about 17 parts. Plan the experiment in DOEsmith."',
  aiExample2: '"The results are in ~/Downloads/runs.xlsx. Which factors matter, and what settings are best if printing should also stay under an hour?"',
  aiIntro: 'DOEsmith includes an MCP server, so AI assistants such as Claude can suggest a design, make the run sheet, enter the results you give them, fit models and find the best settings, using this same calculation engine. Everything they do appears here for you to check.',
  aiPrivacy: 'The assistant can read the factors, runs and results of your DOEsmith projects and sends what it reads to its AI service.',
  aiTitle: 'Connect an AI assistant',
  auto: 'Auto',
  cancel: 'Cancel',
  claudeCode: 'Claude Code',
  claudeDesktop: 'Claude Desktop',
  claudeDesktopHint: 'Settings → Developer → Edit Config, add this to claude_desktop_config.json, and restart Claude.',
  close: 'Close',
  color: 'Colour',
  confirm: 'Confirm',
  copied: 'Copied',
  copy: 'Copy',
  copyFailed: 'Could not copy; select the text and copy it instead.',
  delete: 'Delete',
  hexColor: 'Hex',
  saveFailed: 'Not saved',
  savedTo: 'Saved to {name}',
  showInFolder: 'Show in folder',
  tryAsking: 'Then try asking',
  undoHint: 'You can undo this.',
};

type Dict = typeof en;
export type Key = keyof Dict;

const zh: Dict = {
  aiExample1: '“我想提高 3D 打印件的强度，可以改变喷嘴温度 200–230 °C、层高 0.1–0.3 mm、速度 40–80 mm/s，最多打印 17 个。请在 DOEsmith 里设计试验。”',
  aiExample2: '“结果在 ~/Downloads/runs.xlsx。哪些因素重要？如果打印时间还要在一小时以内，最佳条件是什么？”',
  aiIntro: 'DOEsmith 自带 MCP 服务器。Claude 等 AI 助手可以推荐设计、生成试验记录表、录入你给的结果、拟合模型并寻找最佳条件，用的是同一套计算引擎。它们做的一切都会显示在这里，由你核对。',
  aiPrivacy: 'AI 助手可以读取你的 DOEsmith 项目里的因素、试验和结果，并会把读到的内容发给它的 AI 服务。',
  aiTitle: '连接 AI 助手',
  auto: '自动',
  cancel: '取消',
  claudeCode: 'Claude Code',
  claudeDesktop: 'Claude Desktop',
  claudeDesktopHint: '设置 → 开发者 → 编辑配置，把下面内容加入 claude_desktop_config.json，然后重启 Claude。',
  close: '关闭',
  color: '颜色',
  confirm: '确定',
  copied: '已复制',
  copy: '复制',
  copyFailed: '复制失败，请选中文字后手动复制。',
  delete: '删除',
  hexColor: '十六进制',
  saveFailed: '未保存',
  savedTo: '已保存到 {name}',
  showInFolder: '在文件夹中显示',
  tryAsking: '然后可以这样问',
  undoHint: '这一步可以撤销。',
};

if (import.meta.env?.MODE === 'online') {
  const [e, z] = [en, zh] as unknown as Record<string, string>[];
  e.savedTo = e.savedTo.replace('Saved to', 'Downloaded');
  z.savedTo = z.savedTo.replace('已保存到', '已下载');
  if ('deleteProjectBody' in e) {
    e.deleteProjectBody = 'It is deleted from this browser and cannot be brought back.';
    z.deleteProjectBody = '会从这个浏览器里删除，找不回来。';
  }
}

const dicts: Record<Lang, Dict> = { en, zh };

function initial(): Lang {
  // The address decides first: links from a Chinese page open in Chinese
  const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lang');
  if (asked === 'en' || asked === 'zh') return asked;
  try {
    const saved = localStorage.getItem('doesmith.lang');
    if (saved === 'en' || saved === 'zh') return saved;
  } catch {
    /* storage may be unavailable */
  }
  return typeof navigator !== 'undefined' && /^zh/i.test(navigator.language) ? 'zh' : 'en';
}

let current: Lang = initial();
const listeners = new Set<() => void>();

export function setLang(l: Lang) {
  current = l;
  try {
    localStorage.setItem('doesmith.lang', l);
  } catch {
    /* ignore */
  }
  document.documentElement.lang = l === 'zh' ? 'zh-CN' : 'en';
  listeners.forEach((f) => f());
}

export function getLang(): Lang {
  return current;
}

export function useLang(): Lang {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => current,
  );
}

export function t(key: Key, vars?: Record<string, string | number>): string {
  let s = dicts[current][key] ?? en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** Message of an error from the service or core, in the current language. */
export function errText(e: unknown): string {
  const x = e as { zh?: string; message?: string };
  return (current === 'zh' ? x?.zh : undefined) ?? x?.message ?? String(e);
}

/** A {en, zh} message in the current language. */
export function loc(m: { en: string; zh: string }): string {
  return current === 'zh' ? m.zh : m.en;
}

/** Text written next to where it is used, in both languages. */
export const L = (en: string, zh: string): string => (current === 'zh' ? zh : en);

/** Dates follow the language of the interface, not of the computer. */
export const fmtDate = (d: string | number, time = false): string => new Date(d).toLocaleString(current === 'zh' ? 'zh-CN' : 'en-GB', time ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' });
