import test from 'node:test';import assert from 'node:assert/strict';import {auditSourceIntegrity} from '../tools/corpus-source-audit.mjs';
test('source audit catches lost narrative even when numbering the already-cleaned output covers 100 percent',()=>{
 const source='第一章 起点\n正文。\n他转身离去第二章 归来\n第二章 归来\n正文。';const result={cleanDoc:{正文:'第一章 起点\n正文。\n第二章 归来\n正文。'},sections:[]};const audit=auditSourceIntegrity(source,result);assert.equal(audit.lostPrefixes.length,1);assert.equal(audit.lostPrefixes[0].text,'他转身离去');
});
test('a generated chapter heading alone does not count as evidence that the original prose survived',()=>{
 const audit=auditSourceIntegrity('他转身离去第二章 归来\n正文。',{cleanDoc:{正文:'他转身离去\n《星海》（第2章） 归来\n正文。'},sections:[]});assert.equal(audit.lostPrefixes.length,0);
});
