import test from 'node:test';import assert from 'node:assert/strict';
import {buildStructuredIndex} from '../tools/clean-number/structured-index.mjs';
import {numberText} from '../tools/clean-number/number.mjs';
import {normalizeNovelContent} from '../tools/clean-number/source-text.mjs';
test('model-approved families account for every source heading through template matching or individual review',async()=>{
 const text='《星海纪事》\n'+Array.from({length:15},(_,i)=>`第一卷 远航 第${i+1}章 标题${i}\n\n正文。\n`).join('\n');let seen=0;
 const result=await buildStructuredIndex(text,'副本','local',async input=>{if(input.source==='clean-structure-strategy')return {content:'{"bookName":"星海纪事","families":["volume-chapter"]}'};if(input.source==='clean-structure-review'){seen+=JSON.parse(input.prompt.split('【本批标题】\n')[1]).length;return {content:'{"reject":[],"special":[]}'}}return{content:'{"rows":[]}'}});
 assert.equal(result.chapterCount,15);assert.equal(seen+result.validation.templateMatched,15);assert.equal(result.chapters[14].number,15);assert.equal(result.validation.strategy,'model-approved-template');assert.ok(result.cleanDoc.正文.includes('第一卷 远航'));
});
test('embedded title recovery keeps the preceding prose and only splits model-approved headings',async()=>{
 const result=await buildStructuredIndex('《星海》\n第一章 初见\n正文。第二章 归来\n后文。','星海','local',async input=>({content:input.source==='clean-structure-strategy'?'嗨 {"families":["chapter-章","embedded-chapter"]}':input.source==='clean-structure-review'?'{"reject":[]}':input.source==='clean-structure-confirm'?JSON.stringify({decisions:JSON.parse(input.prompt.split('【待确认剔除条目】\n')[1]).map(r=>({id:r.id,keep:true}))}):'{"rows":[]}'}));
 assert.equal(result.chapterCount,2);assert.match(result.cleanDoc.正文,/正文。\n《星海》/);
});
test('invalid model rejection ids fail explicitly',async()=>{
 await assert.rejects(buildStructuredIndex('1 初见\n正文。','星海','local',async input=>({content:input.source==='clean-structure-strategy'?'{"families":["number-space"]}':'{"reject":["invented"]}'})),/无效/);
});
test('malformed model JSON is retried with an explicit syntax correction request',async()=>{
 let first=true;
 const result=await buildStructuredIndex('第一章 初见\n正文。','星海','local',async input=>{
  if(input.source==='clean-structure-strategy'){if(first){first=false;return{content:'{"families":[invalid]}'}}assert.match(input.prompt,/合法 JSON/);return{content:'{"families":["chapter-章"]}'}}
  return{content:'{"reject":[]}'};
 });assert.equal(result.chapterCount,1);
});
test('numbering a cleaned document follows the confirmed headings instead of discovering extra raw titles',()=>{
 const heading='《星海》（第1章） 初见';const result=numberText(heading+'\n正文。\n第2章 书中报告\n正文。',{chapterHeadings:[heading]});
 assert.equal(result.totals.chapters,1);assert.equal(result.coverage.ratio,1);
});
test('numbering treats confirmed chapter titles containing quotes and sentence punctuation as whole lines',()=>{
 const headings=['《星海》（第1章） “远航者”号','《星海》（第2章） 为什么！现在呢？'];
 const result=numberText(headings.map(h=>h+'\n正文。').join('\n'),{chapterHeadings:headings});
 assert.equal(result.totals.chapters,2);assert.deepEqual(result.chapters.map(c=>c.title),headings);assert.equal(result.coverage.ratio,1);
});
test('HTML export fragments are decoded into readable story text with repeated head metadata removed',()=>{
 const text='07、归来\n<html><head><title>07、归来</title><style>p{color:red}</style></head><body><h1>07、归来</h1><p>他回来了。&nbsp;“你好！”</p></body></html>';
 const result=normalizeNovelContent(text);assert.doesNotMatch(result,/<[^>]+>|color:red/);assert.match(result,/他回来了。/);
});
test('rejection confirmation restores a real chapter while excluding numbered narrative list items',async()=>{
 const text='《星海》\n第一章 初见\n正文。\n一、他转过身，看见同伴追来。\n二、同伴把信递给了他。\n第二章 归来\n正文。';
 const result=await buildStructuredIndex(text,'星海','local',async input=>{
  if(input.source==='clean-structure-strategy')return{content:'{"families":["chapter-章","chinese-punctuation"]}'};
  if(input.source==='clean-structure-review'){const rows=JSON.parse(input.prompt.split('【本批标题】\n')[1]);return{content:JSON.stringify({reject:rows.filter(r=>!r.title.startsWith('第一章')).map(r=>({id:r.id,reason:'待复核'}))})};}
  if(input.source==='clean-structure-confirm'){const reference=JSON.parse(input.prompt.split('【本书主标题格式】\n')[1].split('\n【待确认剔除条目】')[0]);assert.ok(reference.every(r=>!r.startsWith('一、')&&!r.startsWith('二、')));const rows=JSON.parse(input.prompt.split('【待确认剔除条目】\n')[1]);return{content:JSON.stringify({decisions:rows.map(r=>({id:r.id,keep:r.title.startsWith('第二章')}))})};}
  return{content:'{"rows":[]}'};
 });assert.equal(result.chapterCount,2);assert.equal(result.validation.rejected.length,2);assert.match(result.cleanDoc.正文,/一、他转过身/);
});
