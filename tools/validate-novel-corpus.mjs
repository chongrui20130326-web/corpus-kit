import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import readline from 'node:readline';
import {createCleanNumberTool} from './clean-number/service.mjs';
import {decodeNovel} from './clean-number/clean-core/encoding.mjs';
import {normalizeNovelContent} from './clean-number/source-text.mjs';
import {profileHeadings} from './clean-number/heading-profile.mjs';
import {writeJsonAtomic} from '../core/atomic-json.mjs';
import {auditSourceIntegrity} from './corpus-source-audit.mjs';

const sourceDir=process.argv[2]||'J:/小说初筛/筛选后资源/Net_Novel';const base=process.env.VALIDATION_API||'http://127.0.0.1:4175';
const model=process.env.VALIDATION_MODEL||'qwen3.5:9b-uncensored-q8_0_64K';const output=path.resolve('out/corpus-validation');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const files=[...fs.readdirSync('tools/clean-number').filter(s=>s.endsWith('.mjs')).map(s=>'tools/clean-number/'+s),'tools/clean-number/clean-core/invisible.mjs','tools/clean-number/clean-core/parse.mjs','tools/clean-number/clean-core/detect.mjs','tools/clean-number/clean-core/render.mjs','tools/clean-number/clean-core/pipeline.mjs',...fs.readdirSync('prompts').filter(s=>s.startsWith('clean')).map(s=>'prompts/'+s)];
const revision=sha(files.map(f=>fs.readFileSync(f,'utf8')).join('\n'));const cacheDir=path.join(output,'model-cache');fs.mkdirSync(cacheDir,{recursive:true});
const journalFile=path.join(output,'journal.json');let journal={startedAt:new Date().toISOString(),sourceDir,model,revision,books:[]};try{journal={...journal,...JSON.parse(fs.readFileSync(journalFile,'utf8')),revision};}catch{}
const persist=()=>{journal.updatedAt=new Date().toISOString();writeJsonAtomic(journalFile,journal,2);};
const say=value=>console.log(JSON.stringify({at:new Date().toISOString(),...value}));
const requestKey=input=>sha(JSON.stringify({base,prompt:input.prompt,model:input.model,source:input.source,maxTokens:input.maxTokens,temperature:input.temperature??0,system:input.system||'',json:input.json!==false}));
// 这里只复用本清洗管线中无 system、temperature=0 的成功目录识别调用。
// 日志保存了完整 Prompt、模型、阶段、输出上限，匹配成功后沿用原调用 id。
if(fs.existsSync('console-log.jsonl')){
 let seeded=0;const records=readline.createInterface({input:fs.createReadStream('console-log.jsonl','utf8'),crlfDelay:Infinity});
 for await(const line of records){let r;try{r=JSON.parse(line);}catch{continue;}if(r.status!=='ok'||!r.prompt||!/^clean-(?:structure|chapters$|chapter-(?:review|coverage|outlier-review)$|supplementary$)/.test(r.source||''))continue;
  try{const raw=String(r.content||'');JSON.parse(raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1));}catch{continue;}
  const file=path.join(cacheDir,requestKey({...r,temperature:0})+'.json');if(!fs.existsSync(file)){writeJsonAtomic(file,{ok:true,id:r.id,content:r.content,model:r.model,usage:r.usage},0);seeded++;}
 }
 say({status:'checkpoint-indexed',seeded});
}
const names=fs.readdirSync(sourceDir,{withFileTypes:true}).filter(d=>d.isFile()&&/\.txt$/i.test(d.name)).map(d=>({name:d.name,bytes:fs.statSync(path.join(sourceDir,d.name)).size})).sort((a,b)=>a.bytes-b.bytes||a.name.localeCompare(b.name));
const only=process.env.VALIDATION_ONLY;const targets=only?names.filter(n=>n.name.includes(only)):names;
for(const [position,item] of targets.entries()){
 const source=path.join(sourceDir,item.name),buffer=fs.readFileSync(source),sourceHash=sha(buffer),id=sha(item.name).slice(0,16),dir=path.join(output,'books',id);fs.mkdirSync(dir,{recursive:true});
 const prior=journal.books.find(b=>b.name===item.name);if(prior?.revision===revision&&prior?.sourceHash===sourceHash&&prior.status==='passed'&&fs.existsSync(path.join(dir,'result.json'))){say({book:item.name,status:'resume-complete',position:position+1,total:targets.length});continue;}
 const decoded=decodeNovel(buffer);const normalized=normalizeNovelContent(decoded.text);const profile=profileHeadings(normalized);const entry={name:item.name,source,sourceHash,revision,bytes:buffer.length,chars:decoded.text.length,normalizedChars:normalized.length,encoding:decoded.encoding,startedAt:new Date().toISOString(),status:'running',dir,profile:profile.families.map(f=>({id:f.id,count:f.count,samples:f.samples.map(s=>s.raw)})),modelTrace:[]};
 journal.books=journal.books.filter(b=>b.name!==item.name);journal.books.push(entry);persist();say({book:item.name,status:'start',position:position+1,total:targets.length,chars:entry.chars,families:entry.profile.map(f=>[f.id,f.count])});
 try{
  const chat=async input=>{
   const key=requestKey(input),file=path.join(cacheDir,key+'.json');let data;let reused=false;
   if(fs.existsSync(file)){data=JSON.parse(fs.readFileSync(file,'utf8'));reused=true;}else{
    say({book:item.name,phase:input.source,status:'model-start',chars:input.prompt.length});
    let validJson=false;
    for(let attempt=0;attempt<1;attempt++){
     const response=await fetch(base+'/api/console/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(240000)});data=await response.json();if(!data.ok)throw Error(data.error||'模型控制台调用失败');
     try{const raw=String(data.content||'');JSON.parse(raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1));validJson=true;}catch{}
    }
    if(validJson)writeJsonAtomic(file,data,0);
   }
   entry.modelTrace.push({id:data.id,phase:input.source,reused,key,chars:input.prompt.length});persist();say({book:item.name,phase:input.source,status:reused?'cache':'model-done',id:data.id});return data;
  };
  const tool=createCleanNumberTool({root:dir,modelConsole:{chat}});const start=performance.now();
  const result=await tool.clean({name:item.name,content:decoded.text,model,ai:false});
  const number=tool.number({name:result.bookName+'.txt',cleanDoc:result.cleanDoc});
  const val=result.chapterValidation||{};const ids=new Set(result.chapters.map(r=>r.id||'L'+r.index));const repeated=ids.size!==result.chapters.length;
  const missingAccepted=result.chapters.filter(r=>!result.cleanDoc.正文.includes(r.heading));const errors=[];
  if(result.chapterCount===0)errors.push('空目录');if(number.chapters!==result.chapterCount)errors.push(`编号章节 ${number.chapters} 与清洗章节 ${result.chapterCount} 不符`);
  const sourceAudit=auditSourceIntegrity(normalized,result);
  if(sourceAudit.lostPrefixes.length)errors.push(`原始正文前缀丢失 ${sourceAudit.lostPrefixes.length} 处`);
  if(sourceAudit.lostRepairTails.length)errors.push(`粘连修复后的原始正文丢失 ${sourceAudit.lostRepairTails.length} 处`);
  if(number.coverage.sourceChars!==number.coverage.sentenceChars)errors.push('清洗结果编号覆盖字数不一致');if(repeated)errors.push('相同源位置重复入目录');if(missingAccepted.length)errors.push('已确认标题未写入正文');
  const sourceWarnings=[];for(let i=1;i<result.chapters.length;i++){const a=result.chapters[i-1],b=result.chapters[i];if(b.unit===a.unit&&b.number>a.number+1&&a.volumeLabel===b.volumeLabel)sourceWarnings.push({line:b.index+1,from:a.number,to:b.number,title:b.raw});}
  const review=(val.rejected||[]).filter(r=>{const p=profile.rows.find(x=>x.id===r.id||x.index===r.index);return p&&(/chapter/.test(p.family))&&!/[。：“”]/.test(p.raw);});
  const saved={...result};delete saved.structuredText;delete saved.text;
  writeJsonAtomic(path.join(dir,'result.json'),saved,0);
  writeJsonAtomic(path.join(dir,'source-evidence.json'),{sourceHash,encoding:decoded.encoding,normalizationChanged:normalized!==decoded.text,families:profile.families,duplicates:profile.duplicates,sourceWarnings,rejectedNeedsInspection:review,allRejected:val.rejected||[],sourceAudit},2);
  Object.assign(entry,{status:errors.length?'failed':'passed',runStatus:errors.length?'failed':'passed',directoryStatus:sourceAudit.needsReview||review.length?'needs-review':sourceWarnings.length?'source-warning':'verified-structure',sourceAudit,endedAt:new Date().toISOString(),seconds:Math.round((performance.now()-start)/100)/10,bookName:result.bookName,chapters:result.chapterCount,tocItems:result.cleanDoc.目录.length,strategy:val.strategy||'semantic',reviewed:val.reviewed,families:val.families,duplicates:val.duplicateHeadings?.length||0,rejected:val.rejected?.length||0,rejectedNeedsInspection:review.length,sourceWarnings,numbered:number.numbered,numberedChapters:number.chapters,coverage:number.coverage,errors});
  persist();say({book:item.name,status:entry.status,bookName:entry.bookName,chapters:entry.chapters,rejected:entry.rejected,review:review.length,sourceWarnings:sourceWarnings.length,coverage:entry.coverage.ratio,seconds:entry.seconds});
 }catch(error){Object.assign(entry,{status:'failed',endedAt:new Date().toISOString(),error:error.message});persist();say({book:item.name,status:'failed',error:error.message});}
}
say({status:'batch-finished',total:names.length,completed:journal.books.filter(b=>b.revision===revision&&b.status==='passed').length,failed:journal.books.filter(b=>b.revision===revision&&b.status==='failed').map(b=>({name:b.name,error:b.error||b.errors}))});
