import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { decodeNovel } from '../tools/clean-number/clean-core/encoding.mjs';

const source = fs.readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8');
const setup = source.slice(source.indexOf('function setupClean()'), source.indexOf('function setupCharacters()'));
function harness(fetch) {
  const nodes = new Map();
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, { value: '', textContent: '', disabled: false, style: {}, events: {}, addEventListener(name, fn) { this.events[name] = fn; } });
    return nodes.get(id);
  };
  let input;
  vm.runInNewContext(setup + '\nsetupClean();', { $: node, esc: String, fetch, decodeNovel, Uint8Array, document: { createElement() { input = node('file'); return input; }, body: { appendChild() {} } } });
  return { node, pick: async (name) => { input.files = [{ name, arrayBuffer: async () => new TextEncoder().encode('正文。').buffer }]; await input.events.change(); }, run: () => node('cleanRun').events.click() };
}
const result = (title) => ({ ok: true, bookName: title, structuredText: '正文。', chapterCount: 1, cleanDoc: { 书名: title, 目录: ['第一章'], 正文: '正文。' } });
test('selecting another novel clears the prior result and failed runs cannot save it', async () => {
  let fail = false;
  const app = harness(async () => ({ json: async () => fail ? { ok: false, error: '模型失败' } : result('第一本') }));
  await app.pick('第一本.txt'); await app.run();
  assert.equal(app.node('cleanNumber').disabled, false);
  await app.pick('第二本.txt');
  assert.equal(app.node('cleanNumber').disabled, true);
  assert.equal(app.node('cleanTocOut').textContent, '');
  assert.equal(app.node('cleanBookName').value, '第二本');
  fail = true; await app.run();
  assert.equal(app.node('cleanNumber').disabled, true);
  assert.equal(app.node('cleanTocOut').textContent, '');
  assert.match(app.node('cleanStatus').textContent, /模型失败/);
});
test('a response from a previous file cannot replace the newly selected novel', async () => {
  let resolve;
  const app = harness(() => new Promise((done) => { resolve = done; }));
  await app.pick('第一本.txt'); const running = app.run();
  await app.pick('第二本.txt');
  resolve({ json: async () => result('第一本') }); await running;
  assert.equal(app.node('cleanTocOut').textContent, '');
  assert.equal(app.node('cleanNumber').disabled, true);
  assert.equal(app.node('cleanBookName').value, '第二本');
});
