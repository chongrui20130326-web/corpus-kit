import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChapterIndex, collectChapterCandidates, reviewChapterCandidates } from '../tools/clean-number/chapter-index.mjs';
import { runClean } from '../tools/clean-number/clean-core/pipeline.mjs';

test('model selections retain source titles, numbering and separate supplementary sections', async () => {
  const text = '《星海纪事》\n作者：某人\n\n前言\n\n介绍这部作品。\n\n1.初航\n\n正文。\n\n2.归途\n\n清单：\n  1、设备\n  2、物资\n\n后记\n\n完。';
  const candidates = collectChapterCandidates(text);
  const rows = ['前言', '1.初航', '2.归途', '后记'].map((name, i) => ({ index: candidates.find((c) => c.line === name).index, number: i === 1 ? 1 : i === 2 ? 2 : null, kind: i === 0 ? 'preface' : i === 3 ? 'afterword' : 'chapter' }));
  const result = await buildChapterIndex(text, '下载副本', 'local', async () => ({ content: JSON.stringify({ bookName: '星海纪事', rows }) }));
  assert.equal(result.bookName, '星海纪事');
  assert.equal(result.chapterCount, 2);
  assert.deepEqual(result.chapters.map((c) => c.title), ['初航', '归途']);
  assert.deepEqual(result.cleanDoc['目录'], ['前言', '《星海纪事》（第1章） 初航', '《星海纪事》（第2章） 归途', '后记']);
  assert.match(result.cleanDoc['正文'], /1、设备/);
  assert.equal(result.chapters.every((c) => c.source === 'model'), true);
});

test('review uses string location IDs and rejects chapter numbers used as locations', async () => {
  const rows = [{index:100,number:14,line:'二、报告小节',before:'报告内容',after:'报告内容'}];
  const accepted = await reviewChapterCandidates(rows,'local',async()=>({content:JSON.stringify({reject:[{id:'L100',reason:'报告小节'}]})}));
  assert.equal(accepted[0].index,100);
  await assert.rejects(reviewChapterCandidates(rows,'local',async()=>({content:JSON.stringify({reject:[{id:14}]})})),/无效定位标识/);
});

test('volume chapter headings keep source ordinals and do not report normal volume resets', async () => {
  const text = '《江湖纪事》\n\n卷一 第一章 初见\n\n正文。\n\n卷一 第二章 同行\n\n正文。\n\n卷二 第一章 重逢\n\n正文。';
  const rows = collectChapterCandidates(text).filter((r) => /^卷/.test(r.line)).map((r) => ({ index: r.index, number: 99 }));
  const result = await buildChapterIndex(text, '副本', 'local', async () => ({ content: JSON.stringify({ rows }) }));
  assert.deepEqual(result.chapters.map((c) => c.number), [1, 2, 1]);
  assert.deepEqual(result.chapters.map((c) => c.title), ['初见', '同行', '重逢']);
  assert.deepEqual(result.chapters.map((c) => c.volumeLabel), ['卷一', '卷一', '卷二']);
  assert.deepEqual(result.warnings, []);
  const cleaned = await runClean({ buffer: Buffer.from(result.cleanDoc['正文']), name: '副本.txt', options: { ai: false, chapterSections: result.sections } });
  assert.equal(cleaned.summary.stats.chapters, 3);
  assert.equal(cleaned.issues.filter((i) => i.type === 'chapter').length, 0);
  assert.match(cleaned.text, /第1章·卷二/);
});

test('a numbered chapter omitted in the first pass receives a separate model coverage check', async () => {
  const text = '《江湖纪事》\n\n卷一 第一章 初见\n\n正文。\n\n卷一 第二章 同行\n\n正文。';
  const rows = collectChapterCandidates(text).filter((r) => /^卷/.test(r.line));
  const calls = [];
  const result = await buildChapterIndex(text, '副本', 'local', async (input) => {
    calls.push(input.source);
    if (input.source === 'clean-chapter-review') return { content: '{"reject":[]}' };
    return { content: JSON.stringify({ rows: [{ index: rows[input.source === 'clean-chapter-coverage' ? 1 : 0].index }] }) };
  });
  assert.equal(result.chapterCount, 2);
  assert.ok(calls.includes('clean-chapter-coverage'));
});

test('outlier review asks the model about prose wrongly accepted among consistent chapter headings', async () => {
  const text = '《江湖纪事》\n\n' + Array.from({length:12},(_,i)=>`第${i+1}章 故事\n正文。`).join('\n') + '\n他抬起头来说了一段尚未说完的话\n';
  const candidates = collectChapterCandidates(text);
  const chapters = candidates.filter((r) => /^第/.test(r.line));
  const prose = candidates.find((r) => /^他抬/.test(r.line)); let audited = false;
  const result = await buildChapterIndex(text, '副本', 'local', async (input) => {
    if(input.source === 'clean-chapter-outlier-review') { audited=true; assert.match(input.prompt,/第12章/); return {content:JSON.stringify({reject:[{id:'L'+prose.index,reason:'叙事正文'}]})}; }
    if(input.source === 'clean-chapter-review') return {content:'{"reject":[]}'};
    return {content:JSON.stringify({rows:[...chapters,prose].map((r)=>({index:r.index}))})};
  });
  assert.equal(audited,true);
  assert.equal(result.chapterCount,12);
  assert.ok(result.cleanDoc['正文'].includes(prose.line));
});

test('cleaning honors model chapter boundaries instead of converting report subitems into chapters', async () => {
  const heading = '《星海纪事》（第1章） 初航';
  const content = heading + '\n\n研究报告\n（1）单向接触\n（2）双向接触\n\n正文内容。';
  const result = await runClean({ buffer: Buffer.from(content), name: '副本.txt', options: { ai: false, bookName: '星海纪事', chapterSections: [{ heading, title: '初航', number: 1, kind: 'chapter' }] } });
  assert.equal(result.summary.stats.chapters, 1);
  assert.match(result.text, /（1）单向接触/);
  assert.match(result.text, /（2）双向接触/);
  assert.doesNotMatch(result.text, /第2章/);
});
