import test from 'node:test';import assert from 'node:assert/strict';
import {modelSceneCuts,toSceneRanges,validateSceneCuts} from '../core/scene-boundaries.mjs';
const rows=n=>Array.from({length:n},(_,i)=>({n:i+1,text:'他们沿着河岸继续交谈。'}));
test('an uninterrupted scene may span all request windows without a forced cut or a second call',async()=>{
 let calls=0;const cuts=await modelSceneCuts(rows(6),{maxChars:25,chat:async()=>{calls++;return{content:'{"cuts":[]}'}}});assert.deepEqual(cuts,[]);assert.equal(calls,3);
});
test('a real change beginning at the next batch can cut after the preceding sentence',async()=>{
 let calls=0;const cuts=await modelSceneCuts(rows(4),{maxChars:25,chat:async()=>({content:JSON.stringify({cuts:++calls===1?[]:[2]})})});assert.deepEqual(cuts,[2]);
});
test('a chapter tail shorter than six sentences is still reviewed and a short scene is retained',async()=>{
 const input=rows(5);let seen='';const cuts=await modelSceneCuts(input,{chat:async prompt=>{seen=prompt;return{content:'{"cuts":[4]}'}}});assert.ok(seen.includes('5. '));const scenes=toSceneRanges({id:'C1'},input,cuts,'model');assert.deepEqual(scenes.map(s=>[s.from,s.to,s.sentences]),[['S1','S4',4],['S5','S5',1]]);
});
test('the actual target sentence is not truncated to its first 120 characters',async()=>{
 const input=[{n:1,text:'普通叙事。'.repeat(40)+'第二天，他们抵达山城。'}];let prompt='';await modelSceneCuts(input,{chat:async text=>{prompt=text;return{content:'{"cuts":[]}'}}});assert.ok(prompt.includes(input[0].text));
});
test('invalid or invented cuts cannot be silently accepted',()=>{
 for(const cuts of [[1.5],[3],[2,1],[1,1],['1']])assert.throws(()=>validateSceneCuts({cuts},new Set([1,2])));
 assert.deepEqual(validateSceneCuts({cuts:[]},new Set([1,2])),[]);
});
test('a malformed model response is retried once and then fails rather than fabricating a cut',async()=>{
 let calls=0;await assert.rejects(modelSceneCuts(rows(2),{chat:async()=>{calls++;return{content:'{"cuts":[900]}'}}}),/切点/);assert.equal(calls,2);
});
test('a long continuous scene stays intact and all sentence ranges cover exactly once',()=>{
 const input=rows(150),scenes=toSceneRanges({id:'C1'},input,[],'model');assert.equal(scenes.length,1);assert.equal(scenes[0].sentences,150);
 const split=toSceneRanges({id:'C1'},input,[2,149],'model');assert.deepEqual(split.map(s=>s.sentences),[2,147,1]);assert.equal(split.reduce((n,s)=>n+s.sentences,0),150);
});

test('an out-of-window reference cut retries with a smaller window without forcing a boundary',async()=>{
 let calls=0;
 const cuts=await modelSceneCuts(rows(12),{chat:async prompt=>{
   calls++;
   assert.match(prompt,/允许切点编号/);
   return {content:JSON.stringify({cuts:calls<=2?[13]:[]})};
 }});
 assert.deepEqual(cuts,[]);assert.equal(calls,4);
});

test('repeated invalid cuts stop after bounded smaller-window retries',async()=>{
 let calls=0;
 await assert.rejects(modelSceneCuts(rows(20),{chat:async()=>{calls++;return{content:'{"cuts":[999]}'}}}),/切点/);
 assert.equal(calls,6);
});

test('scene cuts are projected from semantic decisions, excluding rejected candidates',()=>{
 const checks=[{cut:1,next:2,newScene:false,change:'连续',evidence:'同一现场的回答和收尾'},
  {cut:2,next:3,newScene:true,change:'独立行动线',evidence:'从办公室切到港口的另一组人物'}];
 assert.deepEqual(validateSceneCuts({checks,cuts:[1,2]},new Set([1,2,3])),[2]);
 assert.deepEqual(validateSceneCuts({checks:[]},new Set([1,2,3])),[]);
});

test('ambiguous or contradictory semantic scene decisions cannot create a boundary',()=>{
 const valid={cut:1,next:2,newScene:true,change:'地点'};
 for(const item of [{...valid,newScene:'false'},{...valid,next:3},{...valid,change:'连续'},{...valid,newScene:false,change:'地点'},{...valid,cut:99,next:100}]){
  assert.throws(()=>validateSceneCuts({checks:[item]},new Set([1,2,3])));
 }
});
