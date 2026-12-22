import test from 'node:test';
import assert from 'node:assert/strict';
import { createCleanNumberTool } from '../tools/clean-number/service.mjs';
import { startCleanNumberServer } from '../tools/clean-number/server.mjs';
import { createCleanNumberManager } from '../tools/clean-number/manager.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectChapterCandidates } from '../tools/clean-number/chapter-index.mjs';

test('default cleaning identifies chapters through console even when optional prose review is unchecked', async () => {
  const content = '《星海纪事》\n\n1.初航\n\n正文内容。\n\n（1）报告小项\n\n2.归途\n\n后续正文。';
  const candidates = collectChapterCandidates(content);
  const calls = [];
  const modelConsole = { async chat(input) {
    calls.push(input.source);
    if (input.source === 'clean-chapter-review') return {content:'{"reject":[]}'};
    return {content:JSON.stringify({bookName:'星海纪事',rows:['1.初航','2.归途'].map((line,i)=>({index:candidates.find((r)=>r.line===line).index,number:i+1}))})};
  } };
  const result = await createCleanNumberTool({modelConsole}).clean({name:'下载副本.txt',content,ai:false});
  assert.equal(result.bookName,'星海纪事');
  assert.equal(result.chapterCount,2);
  assert.equal(result.chapterValidation.modelChapters,2);
  assert.ok(calls.includes('clean-chapters'));
  assert.ok(!calls.includes('clean-number'));
  assert.match(result.text,/（1）报告小项/);
});

test('independent clean-number tool cleans and numbers the same text', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-clean-'));
  const tool = createCleanNumberTool({ root });
  try {
  const cleaned = await tool.clean({ name: '测试.txt', content: '第一章 开始\n\n他说你好。\n\n第二章 继续\n\n她回答。', ai: false });
  assert.equal(cleaned.ok, true);
  const numbered = tool.number({ content: cleaned.text, name: '测试.txt' });
  assert.equal(numbered.ok, true);
  assert.ok(numbered.sentences > 0);
  assert.equal(numbered.doc.schema, 'novel-numbered/v2');
  const imported = tool.importNumbered({ numbered: numbered.numbered, title: '测试书籍' });
  assert.equal(imported.ok, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(imported.work, 'book.json'), 'utf8')).schema, 'corpus-kit/v2');
  assert.ok(fs.existsSync(path.join(imported.work, 'l2', 'mention-table.json')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('clean-number manager starts the tool API and can restart it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-clean-manager-'));
  const manager = createCleanNumberManager({ root, port: 0 });
  try {
    const first = await manager.ensure();
    assert.equal(first.ok, true);
    assert.equal((await fetch(`${first.url}/api/health`).then((r) => r.json())).tool, 'clean-number');
    const second = await manager.restart();
    assert.equal(second.ok, true);
    assert.equal((await fetch(`${second.url}/api/health`).then((r) => r.json())).ok, true);
  } finally { await manager.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('clean-number service can start without the main app', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-clean-server-'));
  const server = await startCleanNumberServer({ root, port: 0 });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/api/health`).then((r) => r.json())).ok, true);
    const response = await fetch(`${base}/api/number/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'demo.txt', content: '第一章 开始。\n第二章 继续。' }) });
    assert.equal((await response.json()).ok, true);
  } finally { await new Promise((resolve) => server.close(resolve)); fs.rmSync(root, { recursive: true, force: true }); }
});
