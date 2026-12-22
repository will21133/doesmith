// A small XML reader (elements, attributes, text, CDATA; namespaces kept as prefixes) and escaping.
// Enough for REFI-QDA files and Office documents; not a validating parser.

export interface XmlNode {
  name: string;
  /** Local name without a namespace prefix. */
  local: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Text directly inside this element (children's text not included). */
  text: string;
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e[0] !== '#') return ENT[e];
    const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
}

/** Escape text for XML; characters XML 1.0 does not allow are dropped. */
export function escapeXml(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

/** Text content: keep line breaks and tabs exactly (as character references) inside attribute values. */
export function escapeAttr(s: string): string {
  return escapeXml(s).replace(/\n/g, '&#10;').replace(/\r/g, '&#13;').replace(/\t/g, '&#9;');
}

export function parseXml(src: string): XmlNode {
  const s = src.replace(/^\uFEFF/, '');
  const root: XmlNode = { name: '#document', local: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  let i = 0;
  const top = () => stack[stack.length - 1];
  // Text is kept both on the element (all of it) and as '#text' children in document order (mixed content)
  const addText = (t: string) => {
    if (!t) return;
    const n = top();
    n.text += t;
    const last = n.children[n.children.length - 1];
    if (last && last.local === '#text') last.text += t;
    else n.children.push({ name: '#text', local: '#text', attrs: {}, children: [], text: t });
  };
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) {
      addText(unescapeXml(s.slice(i)));
      break;
    }
    if (lt > i) addText(unescapeXml(s.slice(i, lt)));
    if (s.startsWith('<!--', lt)) {
      const e = s.indexOf('-->', lt + 4);
      i = e < 0 ? s.length : e + 3;
    } else if (s.startsWith('<![CDATA[', lt)) {
      const e = s.indexOf(']]>', lt + 9);
      addText(s.slice(lt + 9, e < 0 ? s.length : e));
      i = e < 0 ? s.length : e + 3;
    } else if (s.startsWith('<?', lt)) {
      const e = s.indexOf('?>', lt + 2);
      i = e < 0 ? s.length : e + 2;
    } else if (s.startsWith('<!', lt)) {
      // DOCTYPE: skip, including an internal subset
      let depth = 0;
      let j = lt + 2;
      for (; j < s.length; j++) {
        if (s[j] === '[') depth++;
        else if (s[j] === ']') depth--;
        else if (s[j] === '>' && depth <= 0) break;
      }
      i = j + 1;
    } else if (s[lt + 1] === '/') {
      const e = s.indexOf('>', lt);
      const name = s.slice(lt + 2, e).trim();
      // Pop to the matching element (tolerates unclosed elements)
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) {
          stack.length = k;
          break;
        }
      }
      i = e < 0 ? s.length : e + 1;
    } else {
      // Start tag: find the end, respecting quoted attribute values
      let j = lt + 1;
      let q = '';
      for (; j < s.length; j++) {
        const c = s[j];
        if (q) {
          if (c === q) q = '';
        } else if (c === '"' || c === "'") q = c;
        else if (c === '>') break;
      }
      const raw = s.slice(lt + 1, j);
      const self = raw.endsWith('/');
      const body = self ? raw.slice(0, -1) : raw;
      const m = body.match(/^\s*([^\s/>]+)/);
      const name = m ? m[1] : '';
      const attrs: Record<string, string> = {};
      for (const a of body.slice(m ? m[0].length : 0).matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attrs[a[1]] = unescapeXml(a[3] ?? a[4] ?? '');
      const node: XmlNode = { name, local: name.includes(':') ? name.slice(name.indexOf(':') + 1) : name, attrs, children: [], text: '' };
      top().children.push(node);
      if (!self) stack.push(node);
      i = j + 1;
    }
  }
  return root;
}

/** Child elements (no text nodes). */
export const elements = (n: XmlNode | undefined) => (n ? n.children.filter((c) => c.local !== '#text') : []);
/** Children with a local name. */
export const kids = (n: XmlNode | undefined, local: string) => (n ? n.children.filter((c) => c.local === local) : []);
export const kid = (n: XmlNode | undefined, local: string) => n?.children.find((c) => c.local === local);
/** First descendant with a local name. */
export function find(n: XmlNode, local: string): XmlNode | undefined {
  for (const c of n.children) {
    if (c.local === local) return c;
    const f = find(c, local);
    if (f) return f;
  }
  return undefined;
}
/** Attribute by local name (ignoring a namespace prefix). */
export function attr(n: XmlNode, local: string): string | undefined {
  if (n.attrs[local] !== undefined) return n.attrs[local];
  for (const [k, v] of Object.entries(n.attrs)) if (k.endsWith(':' + local)) return v;
  return undefined;
}
