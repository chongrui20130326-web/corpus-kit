import test from 'node:test';import assert from 'node:assert/strict';
import {restoreStructuralHeadings} from '../tools/clean-number/structural-restore.mjs';
import {profileHeadings} from '../tools/clean-number/heading-profile.mjs';
test('a formal parent chapter immediately followed by its first subsection is retained',()=>{
 const p=profileHeadings('第三章这一场大杀\n1．雨夜\n'+'正文。'.repeat(120)+'\n2．白昼\n'+'正文。'.repeat(120));const rows=p.rows;const selected=new Map(rows.slice(1).map(r=>[r.id,{...r,kind:'chapter'}]));
 const restored=restoreStructuralHeadings(rows,selected);assert.ok(selected.has(rows[0].id));assert.equal(restored.length,1);
});
test('a numbered subsection within a consistent source sequence is retained despite a false model rejection',()=>{
 const p=profileHeadings(Array.from({length:5},(_,i)=>`${i+1}．标题${i}\n${'正文。'.repeat(120)}`).join('\n'));const selected=new Map(p.rows.filter(r=>r.number!==3).map(r=>[r.id,r]));restoreStructuralHeadings(p.rows,selected);assert.equal(selected.size,5);
});
test('a prose-like embedded chapter mention is not restored as an authoritative heading',()=>{
 const rows=profileHeadings('他读到了第十三章。”\n后文。').rows;const selected=new Map();restoreStructuralHeadings(rows,selected);assert.equal(selected.size,0);
});
