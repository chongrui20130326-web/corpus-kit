import test from 'node:test';
import assert from 'node:assert/strict';
import {scanInvisible} from '../tools/clean-number/clean-core/invisible.mjs';

test('invisible removal retains preceding character across removed code points and replacement tabs',()=>{
 const result=scanInvisible('中\u200b\u00a0文\t字\n　　缩进\nA\u00a0B');
 assert.equal(result.cleaned,'中文    字\n  缩进\nA B');
 assert.equal(result.total,6);
});

test('long indented text is scanned without repeated flattening of the growing result',()=>{
 const source=('　　'+'中文正文'.repeat(20)+'\n').repeat(12000);
 const start=performance.now();const result=scanInvisible(source);
 assert.equal(result.cleaned,source.replaceAll('　',' '));
 assert.ok(performance.now()-start<4000,'one million characters should scan in under four seconds');
});
