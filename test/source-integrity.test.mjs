import test from 'node:test';import assert from 'node:assert/strict';
import {buildStructuredIndex} from '../tools/clean-number/structured-index.mjs';
import {profileHeadings} from '../tools/clean-number/heading-profile.mjs';
const approve=async input=>({content:input.source==='clean-structure-strategy'?'{"families":["chapter-章"]}':input.source==='clean-structure-confirm'?JSON.stringify({decisions:JSON.parse(input.prompt.split('【待确认剔除条目】\n')[1]).map(r=>({id:r.id,keep:true}))}):'{"reject":[],"rows":[]}'});
test('a short prose prefix before a duplicate glued header survives all source-span edits',async()=>{
 const source='第一章 起点\n正文。\n他转身离去第二章 归来\n第二章 归来\n正文。\n第三章 终点\n正文。';const result=await buildStructuredIndex(source,'星海','local',approve);
 assert.ok(result.cleanDoc.正文.includes('他转身离去'));assert.equal(result.chapterCount,3);assert.ok(result.chapters.every(r=>!r.volumeLabel));
});
test('source table-of-contents copies cannot be restored as body chapter boundaries',async()=>{
 const source='第一章 起点\n第二章 归来\n'+'这是书前说明。'.repeat(40)+'\n第一章 起点\n'+'这是正文。'.repeat(80)+'\n第二章 归来\n正文。';
 const profile=profileHeadings(source);const toc=profile.rows.filter(r=>r.structuralRole==='toc-entry');assert.equal(toc.length,2);
 const result=await buildStructuredIndex(source,'星海','local',async input=>({content:input.source==='clean-structure-strategy'?'{"families":["chapter-章"]}':'{"reject":[],"rows":[]}'}));assert.deepEqual(result.chapters.map(r=>r.number),[1,2]);
});
test('an overlong glued header is retained as a repair candidate rather than silently omitted',()=>{
 const source='第五章长夜1．灯火'+'他停下了脚步。'.repeat(20)+'\n2．白昼\n正文。';const p=profileHeadings(source);assert.ok(p.rows.some(r=>r.number===5&&r.needsBoundaryRepair));
});
