import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSourceHeading,profileHeadings} from '../tools/clean-number/heading-profile.mjs';
import {createCleanNumberTool} from '../tools/clean-number/service.mjs';
import {buildStructuredIndex} from '../tools/clean-number/structured-index.mjs';

test('exported chapter headings preserve the chapter title and volume without treating the book name as a part',()=>{
 for(const [raw,title,volume] of [['《星海》（第1章）','',''],['《星海》(第2章) 归来','归来',''],['《星海》（第3章·第一卷（上）） 夜航（终）','夜航（终）','第一卷（上）']]){
  const row=parseSourceHeading(raw);assert.equal(row.title,title);assert.equal(row.volumeLabel,volume);assert.equal(row.sourceBookName,'星海');assert.equal(row.family,'chapter-章');
 }
});

test('normalized headings without subtitles remain eligible even when the book name contains metadata words',()=>{
 const source=[1,2,3,4].map(n=>`《更新故事》（第${n}章）\n${'他沿着河岸走去。'.repeat(35)}`).join('\n');
 const p=profileHeadings(source);assert.equal(p.rows.filter(r=>!r.structuralRole).length,4);assert.deepEqual(p.families.map(f=>f.id),['chapter-章']);
});

test('a chapter reference in an exported chapter subtitle does not split that normalized heading',()=>{
 const p=profileHeadings('《第七章往事》（第1章） 回看第三章\n正文。');assert.equal(p.rows.length,1);assert.equal(p.rows[0].number,1);assert.equal(p.rows[0].title,'回看第三章');
});

test('cleaning exported text again keeps the same directory and original book name',async()=>{
 const modelConsole={async chat(){return {content:'{"bookName":"星海","families":["chapter-章"]}'};}};
 const tool=createCleanNumberTool({modelConsole});const content=[1,2,3,4].map(n=>`第${n}章\n${'他沿着河岸走去。'.repeat(35)}`).join('\n');
 const first=await tool.clean({name:'星海.txt',content,ai:false});
 const second=await tool.clean({name:'星海-清洗后.txt',content:first.cleanDoc.正文,ai:false});
 assert.equal(second.bookName,'星海');assert.equal(second.chapterCount,4);assert.deepEqual(second.cleanDoc.目录,first.cleanDoc.目录);
});

test('no structural heading families falls back without asking the model to choose nonexistent ids',async()=>{
 const result=await buildStructuredIndex('这段文字没有编号标题。','星海','local',async()=>{throw Error('must not request a nonexistent family');});assert.equal(result,null);
});
