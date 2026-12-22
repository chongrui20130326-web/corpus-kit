import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument } from '../tools/clean-number/clean-core/parse.mjs';
import { detectIrrelevant } from '../tools/clean-number/clean-core/detect.mjs';
import { renderDocument } from '../tools/clean-number/clean-core/render.mjs';

test('rendering long novels does not rescan every issue for every paragraph', () => {
  const text = Array.from({ length: 500 }, (_, i) => `这是第${i}段正常正文。`).join('\n');
  const doc = parseDocument(text, text, '测试'); let reads = 0;
  const issues = doc.paragraphs.map((p, i) => ({ id: 'I' + i, type: 'indent', severity: 'fix', get blockIds() { reads++; return [p.id]; } }));
  const result = renderDocument(doc, { issues });
  assert.equal(result.blocks.length, 500);
  assert.deepEqual(result.blocks[499].issueIds, ['I499']);
  assert.ok(reads < 10000, '问题关联重复扫描次数：' + reads);
});
test('irrelevant-content detection finds chapter edges without rescanning the paragraph list', () => {
  let reads = 0;
  const paragraphs = Array.from({ length: 500 }, (_, i) => ({ get id() { reads++; return 'P' + i; }, core: '这是一段长度超过十八个字且不包含广告的正常正文。', chapterIndex: 1, lineNo: i + 1 }));
  assert.equal(detectIrrelevant({ paragraphs, chapters: [] }).issues.length, 0);
  assert.ok(reads < 10000, '段落边界重复扫描次数：' + reads);
});
test('merged paragraphs keep shared issue labels once in their original issue order', () => {
  const text = '第一段\n第二段'; const doc = parseDocument(text, text, '测试'); const [a,b] = doc.paragraphs;
  const issues = [{ id:'shared', type:'truncation', blockIds:[a.id,b.id] },{ id:'b-only', type:'indent', blockIds:[b.id] },{id:'a-only',type:'indent',blockIds:[a.id]}];
  const result = renderDocument(doc, { issues, edges:[{accepted:true,prevId:a.id,nextId:b.id,join:''}] });
  assert.equal(result.blocks.length,1);
  assert.deepEqual(result.blocks[0].issueIds,['shared','b-only','a-only']);
});
