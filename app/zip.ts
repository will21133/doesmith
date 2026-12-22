// Minimal zip reader and writer (deflate), enough for .docx, .xlsx, .odt and .qdpx files.
import { inflateRawSync, deflateRawSync, crc32 } from 'node:zlib';
import { UserError } from '../core/model.ts';

interface Entry {
  name: string;
  method: number;
  size: number;
  usize: number;
  offset: number;
}

export class ZipReader {
  private buf: Buffer;
  entries: Map<string, Entry>;
  constructor(buf: Buffer, what = 'file') {
    this.buf = buf;
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new UserError(`This is not a valid ${what} (not a zip archive).`, `这不是有效的${what}（不是 zip 压缩包）。`);
    const count = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    this.entries = new Map();
    for (let k = 0; k < count; k++) {
      if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new UserError(`The ${what} is damaged.`, `${what}已损坏。`);
      const flags = buf.readUInt16LE(p + 8);
      const method = buf.readUInt16LE(p + 10);
      const size = buf.readUInt32LE(p + 20);
      const usize = buf.readUInt32LE(p + 24);
      const nameLen = buf.readUInt16LE(p + 28);
      const extraLen = buf.readUInt16LE(p + 30);
      const commentLen = buf.readUInt16LE(p + 32);
      const offset = buf.readUInt32LE(p + 42);
      const raw = buf.subarray(p + 46, p + 46 + nameLen);
      const name = (flags & 0x800 ? raw.toString('utf8') : raw.toString('latin1')).replace(/\\/g, '/').replace(/^\//, '');
      this.entries.set(name, { name, method, size, usize, offset });
      p += 46 + nameLen + extraLen + commentLen;
    }
  }
  /** Find an entry by name, ignoring case if there is no exact match. */
  find(name: string): string | undefined {
    if (this.entries.has(name)) return name;
    const low = name.toLowerCase();
    for (const k of this.entries.keys()) if (k.toLowerCase() === low) return k;
    return undefined;
  }
  read(name: string): Buffer | undefined {
    const key = this.find(name);
    if (!key) return undefined;
    const e = this.entries.get(key)!;
    const p = e.offset;
    if (this.buf.readUInt32LE(p) !== 0x04034b50) throw new UserError('The archive is damaged.', '压缩包已损坏。');
    const start = p + 30 + this.buf.readUInt16LE(p + 26) + this.buf.readUInt16LE(p + 28);
    const data = this.buf.subarray(start, start + e.size);
    if (e.usize > 2_000_000_000) throw new UserError('A file in the archive is too large.', '压缩包里的文件太大。');
    if (e.method === 0) return data;
    if (e.method === 8) return inflateRawSync(data, { maxOutputLength: 2_000_000_000 });
    throw new UserError('The archive uses an unsupported compression method.', '压缩包使用了不支持的压缩方式。');
  }
  text(name: string): string | undefined {
    const b = this.read(name);
    return b?.toString('utf8');
  }
}

export function zip(files: { name: string; data: Buffer | string }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const data = typeof f.data === 'string' ? Buffer.from(f.data, 'utf8') : f.data;
    const name = Buffer.from(f.name, 'utf8');
    const comp = deflateRawSync(data, { level: 6 });
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0x00210000, 10); // 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(0x00210000, 12);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(comp.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
