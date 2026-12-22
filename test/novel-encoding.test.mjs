import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const decoder = fs.readFileSync(new URL('../tools/clean-number/clean-core/encoding.mjs', import.meta.url), 'utf8').replaceAll('export function ', 'function ');
test('browser import decodes GBK bytes before sending text to the model without Node globals', () => {
  const decode = vm.runInNewContext(decoder + '\ndecodeNovel', { TextDecoder, Uint8Array });
  const bytes = new Uint8Array([0xb5,0xda,0xd2,0xbb,0xd5,0xc2,0x20,0xcf,0xe0,0xd2,0xc0,0xce,0xaa,0xc3,0xfc]);
  const result = decode(bytes);
  assert.equal(result.text, '第一章 相依为命');
  assert.equal(result.encoding, 'GB18030');
  assert.equal(decode(new TextEncoder().encode('《星海纪事》')).text, '《星海纪事》');
  assert.equal(decode(new Uint8Array([0xff,0xfe,0x2c,0x7b,0x00,0x4e,0xe0,0x7a])).text, '第一章');
});
