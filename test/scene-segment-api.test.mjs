import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startApp} from '../app.mjs';

for(const responseFormat of ['legacy','semantic'])test('manual scene API preserves model boundaries and report coverage: '+responseFormat,async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'corpus-scenes-'));
  const bookDir=path.join(root,'neutral');fs.mkdirSync(path.join(bookDir,'l2'),{recursive:true});
  const sentences=Array.from({length:151},(_,index)=>({sid:'S'+(index+1),text:'他们继续沿着河岸交谈。'}));
  const paragraphs=[];
  for(let i=0;i<sentences.length;i+=10)paragraphs.push({id:'P'+i,sentences:sentences.slice(i,i+10)});
  fs.writeFileSync(path.join(bookDir,'book.json'),JSON.stringify({chapters:[{id:'C1',title:'河岸',paragraphs}]}));
  let calls=0;
  const modelConsole={async handle(request,response,url){
    if(url.pathname!=='/api/console/chat')return false;
    for await(const _ of request){};
    const content=responseFormat==='legacy'?{cuts:[2,150]}:{checks:[
      {cut:2,next:3,newScene:true,change:'地点'},
      {cut:149,next:150,newScene:false,change:'连续'},
      {cut:150,next:151,newScene:true,change:'时间'}
    ],cuts:[149]};
    calls++;response.setHeader('Content-Type','application/json');response.end(JSON.stringify({ok:true,content:JSON.stringify(content)}));return true;
  }};
  const previousConsole=process.env.CONSOLE_URL;
  const app=await startApp({root,port:0,modelConsole});
  try{
    const started=await fetch(app.url+'/api/scenes/segment',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'neutral'})});
    assert.equal(started.status,200);assert.equal((await started.json()).started,true);
    const deadline=Date.now()+8000;
    while(globalThis.__sceneJob?.running&&Date.now()<deadline)await delay(30);
    assert.equal(globalThis.__sceneJob?.running,false,'synthetic scene test did not finish');
    assert.equal(globalThis.__sceneJob?.phase,'done',globalThis.__sceneJob?.error);
    const doc=JSON.parse(fs.readFileSync(path.join(bookDir,'l2','scenes-llm.json')));
    const verified=JSON.parse(fs.readFileSync(path.join(bookDir,'l2','segmentation.verify.json')));
    const done=JSON.parse(fs.readFileSync(path.join(bookDir,'l2','scenes.done.json')));
    assert.deepEqual(doc.scenes.map(scene=>[scene.from,scene.to,scene.sentences]),[['S1','S2',2],['S3','S150',148],['S151','S151',1]]);
    assert.equal(calls,1);assert.equal(verified.ok,true);assert.equal(verified.coveredSentences,151);
    assert.equal(verified.duplicateSentences,0);assert.equal(verified.missingSentences,0);
    assert.equal(verified.scenes,doc.scenes.length);assert.equal(done.scenes,doc.scenes.length);
  }finally{
    await new Promise(resolve=>app.server.close(resolve));
    if(previousConsole===undefined)delete process.env.CONSOLE_URL;else process.env.CONSOLE_URL=previousConsole;
    delete globalThis.__sceneJob;
    fs.rmSync(root,{recursive:true,force:true});
  }
});

for(const mode of ['resume','fresh','source-changed'])test('manual scene retry handles checkpoint mode: '+mode,async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'corpus-scene-resume-'));
  const bookDir=path.join(root,'neutral'),l2=path.join(bookDir,'l2');fs.mkdirSync(l2,{recursive:true});
  const chapter=(id,start,count)=>({id,title:'河岸',paragraphs:[{id:'P'+id,sentences:Array.from({length:count},(_,i)=>({sid:'S'+(start+i),text:'他们继续交谈。'}))}]});
  fs.writeFileSync(path.join(bookDir,'book.json'),JSON.stringify({chapters:[chapter('C1',1,10),chapter('C2',11,3)]}));
  const completed=[{chapterId:'C1',from:'S1',to:'S5',sentences:5,source:'model',order:1},{chapterId:'C1',from:'S6',to:'S10',sentences:5,source:'model',order:2}];
  fs.writeFileSync(path.join(l2,'scenes.partial.jsonl'),completed.map(s=>JSON.stringify(s)).join('\n')+'\n');
  fs.writeFileSync(path.join(l2,'scenes.progress.json'),JSON.stringify({chapters:['C1']}));
  fs.writeFileSync(path.join(l2,'segmentation.verify.json'),JSON.stringify({ok:false,errors:['C2：切点越界']}));
  if(mode==='source-changed')for(const name of ['scenes.partial.jsonl','scenes.progress.json'])fs.utimesSync(path.join(l2,name),new Date(0),new Date(0));
  let calls=0;
  const modelConsole={async handle(request,response,url){
    if(url.pathname!=='/api/console/chat')return false;
    for await(const _ of request){};
    calls++;response.setHeader('Content-Type','application/json');response.end(JSON.stringify({ok:true,content:'{"cuts":[]}'}));return true;
  }};
  const previousConsole=process.env.CONSOLE_URL;
  const app=await startApp({root,port:0,modelConsole});
  try{
    const started=await fetch(app.url+'/api/scenes/segment',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'neutral',...(mode==='fresh'?{resume:false}:{})})}).then(r=>r.json());
    assert.equal(started.started,true);
    const deadline=Date.now()+8000;while(globalThis.__sceneJob?.running&&Date.now()<deadline)await delay(30);
    assert.equal(globalThis.__sceneJob?.phase,'done',globalThis.__sceneJob?.error);
    const doc=JSON.parse(fs.readFileSync(path.join(l2,'scenes-llm.json')));
    assert.deepEqual(doc.scenes.map(scene=>[scene.from,scene.to]),mode==='resume'?[['S1','S5'],['S6','S10'],['S11','S13']]:[['S1','S10'],['S11','S13']]);
    assert.equal(calls,mode==='resume'?1:2);
    assert.equal(started.resumed,mode==='resume');
    assert.equal(doc.totals.modelChapters,2);
  }finally{
    await new Promise(resolve=>app.server.close(resolve));
    if(previousConsole===undefined)delete process.env.CONSOLE_URL;else process.env.CONSOLE_URL=previousConsole;
    delete globalThis.__sceneJob;fs.rmSync(root,{recursive:true,force:true});
  }
});
