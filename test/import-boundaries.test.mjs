import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCleanNumberTool } from '../tools/clean-number/service.mjs';
import { numberText } from '../tools/clean-number/number.mjs';
test('numbered paragraph ranges stop at chapter boundaries for directory previews', () => {
  const doc = numberText('第一章 开始\n第一段。\n第二章 继续\n第二段。');
  assert.equal(doc.chapters.length, 2);
  for (const chapter of doc.chapters) {
    assert.ok(chapter.paragraphs.length > 0);
    for (const id of chapter.paragraphs) {
      const para = doc.paragraphs.find((p) => p.id === id);
      assert.ok(Number(para.from.slice(1)) >= Number(chapter.from.slice(1)));
      assert.ok(Number(para.to.slice(1)) <= Number(chapter.to.slice(1)));
    }
  }
});
test('import clips global paragraphs at chapter boundaries and keeps front matter', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-boundaries-'));
  try {
    const file = path.join(root, 'input.json');
    fs.writeFileSync(file, JSON.stringify({ source: { file: '测试.txt' }, sentences: [1,2,3,4,5].map((n) => ({id:'S'+n,text:'句'+n})), paragraphs: [{id:'P1',from:'S1',to:'S4'},{id:'P2',from:'S5',to:'S5'}], chapters:[{id:'C1',title:'第一章',from:'S2',to:'S3'},{id:'C2',title:'第二章',from:'S4',to:'S5'}] }));
    const imported = createCleanNumberTool({root}).importNumbered({numbered:file,title:'测试'});
    const book = JSON.parse(fs.readFileSync(path.join(imported.work,'book.json'),'utf8'));
    assert.deepEqual(book.chapters.map((c)=>c.paragraphs.flatMap((p)=>p.sentences.map((s)=>s.sid))), [['S2','S3'],['S4','S5']]);
    assert.deepEqual(book.frontMatter.map((s)=>s.id), ['S1']);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});
