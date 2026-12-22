import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {startCleanNumberServer} from './clean-number/server.mjs';
import {decodeNovel} from './clean-number/clean-core/encoding.mjs';
import {normalizeNovelContent} from './clean-number/source-text.mjs';
import {auditSourceIntegrity} from './corpus-source-audit.mjs';
const source=process.argv[2]||'J:/小说初筛/筛选后资源/Net_Novel/剑来.txt';
const root=path.resolve('out/corpus-validation/api-check');fs.mkdirSync(root,{recursive:true});
const gateway=process.env.VALIDATION_API||'http://127.0.0.1:4175';const model=process.env.VALIDATION_MODEL||'qwen3.5:9b-uncensored-q8_0_64K';
const modelConsole={async chat(input){const response=await fetch(gateway+'/api/console/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(240000)});const data=await response.json();if(!data.ok)throw Error(data.error);return data;}};
const server=await startCleanNumberServer({root,port:0,modelConsole});
try{
 const url='http://127.0.0.1:'+server.address().port;
 const post=async(route,body)=>{const response=await fetch(url+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(900000)});const data=await response.json();if(!data.ok)throw Error(data.error);return data;};
 const buffer=fs.readFileSync(source),decoded=decodeNovel(buffer);const input={name:path.basename(source),content:decoded.text,ai:false,model};const start=performance.now();
 const clean=await post('/api/clean/run',input);const numbered=await post('/api/number/run',{cleanDoc:clean.cleanDoc,name:clean.bookName+'.txt'});const imported=await post('/api/number/import',{numbered:numbered.numbered,title:clean.bookName});
 const journal=JSON.parse(fs.readFileSync('out/corpus-validation/journal.json','utf8'));const baseline=journal.books.find(b=>b.name===path.basename(source));const expected=JSON.parse(fs.readFileSync(path.join(baseline.dir,'result.json'),'utf8'));
 const directoryMatchesBatch=JSON.stringify(clean.chapters.map(c=>c.heading))===JSON.stringify(expected.chapters.map(c=>c.heading));
 const sourceAudit=auditSourceIntegrity(normalizeNovelContent(decoded.text),clean);
 const report={at:new Date().toISOString(),source,sourceHash:crypto.createHash('sha256').update(buffer).digest('hex'),encoding:decoded.encoding,requestBytes:Buffer.byteLength(JSON.stringify(input)),model,chapters:clean.chapterCount,numberedChapters:numbered.chapters,directoryMatchesBatch,coverage:numbered.coverage,seconds:Math.round((performance.now()-start)*10)/10000,sourceAudit,imported};
 fs.writeFileSync(path.join(root,'api-report.json'),JSON.stringify(report,null,2),'utf8');console.log(JSON.stringify(report));
 if(!directoryMatchesBatch||clean.chapterCount!==numbered.chapters||numbered.coverage.sourceChars!==numbered.coverage.sentenceChars||sourceAudit.lostPrefixes.length||sourceAudit.lostRepairTails.length||sourceAudit.needsReview)process.exitCode=1;
}finally{await new Promise(resolve=>server.close(resolve));}
