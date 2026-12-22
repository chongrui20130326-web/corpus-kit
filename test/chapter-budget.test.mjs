import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChapterIndex, reviewChapterCandidates } from '../tools/clean-number/chapter-index.mjs';

test('reviewing a large directory splits requests within the model input budget',async()=>{
  const rows=Array.from({length:800},(_,i)=>({index:i,line:`第${i+1}章 标题`,before:'前文'.repeat(50),after:'后文'.repeat(50)}));
  let calls=0;
  await reviewChapterCandidates(rows,'local',async(input)=>{calls++;assert.ok(input.prompt.length<=24000,'目录复核请求超限：'+input.prompt.length);return {content:'{"reject":[]}'};});
  assert.ok(calls>1);
});
test('long global outlines cannot overflow any chapter classification request',async()=>{
  const text=Array.from({length:1200},(_,i)=>`第${i+1}章 ${'长标题'.repeat(15)}\n\n正文内容。\n`).join('\n');
  let calls=0;
  await buildChapterIndex(text,'长篇测试','local',async(input)=>{calls++;assert.ok(input.prompt.length<=24000,'章节识别请求超限：'+input.prompt.length);return {content:'{"rows":[]}'};});
  assert.ok(calls>1);
});
