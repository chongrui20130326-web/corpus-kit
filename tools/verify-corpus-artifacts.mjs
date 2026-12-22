import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {createCleanNumberTool} from './clean-number/service.mjs';
const root=path.resolve('out/corpus-validation');const j=JSON.parse(fs.readFileSync(path.join(root,'journal.json'),'utf8'));
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const checks=[];const imports=[];const duplicates=new Map();
for(const book of j.books){
 const errors=[];if(book.revision!==j.revision||book.status!=='passed')errors.push('not-complete-for-current-revision');
 if(book.directoryStatus==='needs-review')errors.push('unreviewed-source-headings');
 if(sha(fs.readFileSync(book.source))!==book.sourceHash)errors.push('source-fingerprint-changed');
 const file=path.join(book.dir,'result.json');
 if(fs.existsSync(file)){
  const r=JSON.parse(fs.readFileSync(file,'utf8'));const headings=new Set(r.cleanDoc.正文.split('\n').map(l=>l.trim()));
  if(!duplicates.has(book.sourceHash))duplicates.set(book.sourceHash,[]);duplicates.get(book.sourceHash).push({name:book.name,outputHash:sha(r.cleanDoc.正文)});
  for(const c of r.chapters)if(!headings.has(c.heading))errors.push('missing-rendered-heading:'+c.id);
  if(book.numbered&&fs.existsSync(book.numbered)){
   const n=JSON.parse(fs.readFileSync(book.numbered,'utf8'));
   if(n.coverage.sourceChars!==n.coverage.sentenceChars)errors.push('numbering-character-mismatch');
   if(n.chapters.length!==r.chapters.length)errors.push('chapter-count-mismatch');
   const expected=new Set(r.chapters.map(c=>c.heading));for(const c of n.chapters)if(!expected.has(c.title))errors.push('unconfirmed-numbered-heading');
  }else errors.push('numbered-artifact-missing');
 }
 checks.push({name:book.name,sourceUnchanged:!errors.includes('source-fingerprint-changed'),chapters:book.chapters,errors});
}
// 三种代表性目录在独立目录中验证真正的编号→导入链路，不写正式书库。
for(const name of ['三体I：地球往事.txt','大唐双龙传.txt','异兽迷城 (澎湃) (Z-Library).txt']){
 const book=j.books.find(b=>b.name===name);if(!book||book.status!=='passed'||book.revision!==j.revision)continue;
 const tool=createCleanNumberTool({root:path.join(root,'import-check',path.basename(book.dir))});
 const imported=tool.importNumbered({numbered:book.numbered,title:book.bookName});
 const stored=JSON.parse(fs.readFileSync(path.join(imported.work,'book.json'),'utf8'));const numbered=JSON.parse(fs.readFileSync(book.numbered,'utf8'));
 const ids=stored.chapters.flatMap(c=>c.paragraphs.flatMap(p=>p.sentences.map(s=>Number(s.sid.slice(1)))));const seen=new Set(ids);
 const first=Number(numbered.chapters[0].from.slice(1));const missing=numbered.sentences.filter(s=>s.n>=first&&!seen.has(s.n));
 imports.push({name,expected:book.chapters,imported:stored.chapterCount,duplicateSentenceIds:ids.length-seen.size,missingBodySentences:missing.length,work:imported.work});
}
const duplicateGroups=[...duplicates.values()].filter(group=>group.length>1);const duplicateMismatches=duplicateGroups.filter(group=>new Set(group.map(r=>r.outputHash)).size>1);
const result={at:new Date().toISOString(),revision:j.revision,checks,imports,duplicateGroups,duplicateMismatches};fs.writeFileSync(path.join(root,'artifact-verification.json'),JSON.stringify(result,null,2),'utf8');
console.log(JSON.stringify({checked:checks.length,failed:checks.filter(c=>c.errors.length),imports,duplicateMismatches}));
if(checks.length!==38||checks.some(c=>c.errors.length)||duplicateMismatches.length||imports.some(r=>r.expected!==r.imported||r.duplicateSentenceIds||r.missingBodySentences))process.exitCode=1;
