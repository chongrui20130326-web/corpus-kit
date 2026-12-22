import test from 'node:test';import assert from 'node:assert/strict';
import {profileHeadings} from '../tools/clean-number/heading-profile.mjs';
import {repairCompoundHeadings} from '../tools/clean-number/heading-repair.mjs';
import {checkedBatch} from '../tools/clean-number/model-json.mjs';
test('repairing glued parent and subsection titles retains their exact source spans and the story tail',async()=>{
 const text='第七章长夜1．灯火他停下了脚步。\n正文。\n2．白昼\n正文。';const profile=profileHeadings(text);const original=profile.rows[0];
 const repairs=await repairCompoundHeadings(text,profile,'local',async()=>({content:JSON.stringify({rows:[{id:original.id,headings:['第七章长夜','1．灯火']}]})}));
 assert.equal(repairs.length,1);assert.deepEqual(profile.rows.slice(0,2).map(r=>text.slice(r.start,r.end)),['第七章长夜','1．灯火']);assert.equal(text.slice(profile.rows[1].end).startsWith('他停下了脚步。'),true);
});
test('an invalid batch location is retried in smaller batches without accepting the invented id',async()=>{
 const rows=[{id:'L1'},{id:'L2'},{id:'L3'},{id:'L4'}];let calls=0;
 const result=await checkedBatch(async input=>{calls++;const batch=JSON.parse(input.prompt.slice(1));return {content:batch.length>2?'{"reject":["invented"]}':'{"reject":[]}'}} ,{prefix:'\n',model:'local',source:'test'},rows,'review');
 assert.equal(calls,3);assert.deepEqual(result.flatMap(r=>r.batch.map(x=>x.id)),rows.map(r=>r.id));
});
test('nested numbered sentences and quoted unit references are recorded as narrative roles',()=>{
 const text='第一章 初见\n一、他转身大喝！\n二、同伴迎了上来！\n第二章 风起\n正文。\n第三章 归来\n他读到了第十三章。”\n正文。';const p=profileHeadings(text);
 assert.equal(p.rows.filter(r=>r.structuralRole==='nested-narrative-list').length,2);assert.ok(p.rows.some(r=>r.structuralRole==='quoted-chapter-mention'));
});
test('every overlong boundary candidate is processed when the repair input spans multiple batches',async()=>{
 const text=Array.from({length:9},(_,i)=>`第${i+1}章长夜${'他停下了脚步。'.repeat(20)}`).join('\n');const profile=profileHeadings(text);
 await repairCompoundHeadings(text,profile,'local',async input=>{const rows=JSON.parse(input.prompt.split('【待修复边界】\n')[1]);return{content:JSON.stringify({rows:rows.map(r=>({id:r.id,headings:[r.line.match(/^第\d+章长夜/)[0]]}))})};});
 assert.equal(profile.rows.length,9);assert.ok(profile.rows.every(r=>!r.needsBoundaryRepair));
});
