// Text files that are no UTF-8: Western European ones (Windows-1252) and Chinese ones (GB18030).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeText } from '../app/importers.ts';

const read = (b: Buffer) => decodeText(b);

test('European files are not taken for Chinese, however short', () => {
  assert.equal(read(Buffer.from('Name,Score\nMüller,3\nSmith,4\n', 'latin1')), 'Name,Score\nMüller,3\nSmith,4\n');
  for (const w of ['Zoë', 'pää', 'SÄÄ', 'HÄÄT', 'KÄÄNTÄÄ', 'Größe_cm', 'Qualité_1', 'señor, ¿qué?', '¡Él', 'François', 'São João', 'Åse', 'Þór', '20°C', 'µm', '±0.5', '«été»'])
    for (const s of [w, `Name,Score\n${w},3\nSmith,4\n`, `id;${w}\n1;2,5\n`]) assert.equal(read(Buffer.from(s, 'latin1')), s);
  assert.equal(read(Buffer.from([0x49, 0x92, 0x6d, 0x20, 0x93, 0x6f, 0x6b, 0x94])), 'I’m “ok”');
});

test('Chinese files stay Chinese, however short', () => {
  for (const [hex, s] of [
    ['d0d5c3fb2cb7d6cafd0ad5c5ceb02c330a', '姓名,分数\n张伟,3\n'],
    ['4e616d652c53636f72650ac0eeab682c330a536d6974682c340a', 'Name,Score\n李玥,3\nSmith,4\n'],
    ['c4d0', '男'],
    ['41d7e9', 'A组'],
    ['78d6e1', 'x轴'],
    ['e2f9', '怡'],
    ['4c656e67746828a6cc6d29', 'Length(μm)'],
    ['87f88c57', '國學'],
    ['c4e3bac3a3a1', '你好！'],
  ])
    assert.equal(read(Buffer.from(hex, 'hex')), s);
});
