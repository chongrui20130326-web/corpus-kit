import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {decodeNovel} from './clean-number/clean-core/encoding.mjs';
import {normalizeNovelContent} from './clean-number/source-text.mjs';
import {profileHeadings} from './clean-number/heading-profile.mjs';
const root=path.resolve('out/corpus-validation'),file=path.join(root,'journal.json');
const j=JSON.parse(fs.readFileSync(file,'utf8'));const review=JSON.parse(fs.readFileSync(path.join(root,'manual-directory-review.json'),'utf8'));
if(j.books.length!==38||j.books.some(b=>b.revision!==j.revision||b.status!=='passed'))throw Error('All 38 current results must pass before final source review');
let resolved=0;
for(const book of j.books){
 const decisions=review.decisions.filter(d=>d.name===book.name);if(!decisions.length)continue;
 const raw=fs.readFileSync(book.source),hash=crypto.createHash('sha256').update(raw).digest('hex');
 const source=normalizeNovelContent(decodeNovel(raw).text),lines=source.split('\n'),profile=profileHeadings(source);
 const result=JSON.parse(fs.readFileSync(path.join(book.dir,'result.json'),'utf8'));
 for(const d of decisions){
  if(d.sourceHash!==hash||d.sourceLine!==lines[d.index]||!profile.rows.some(r=>r.id===d.id&&r.raw===d.candidate))throw Error('Manual source evidence changed: '+d.id);
  if(result.chapters.some(c=>c.id===d.id))throw Error('A reviewed narrative reference is still in the directory: '+d.id);
 }
 const ids=new Set(decisions.map(d=>d.id));const evidenceFile=path.join(book.dir,'source-evidence.json'),e=JSON.parse(fs.readFileSync(evidenceFile,'utf8'));
 const remaining=(book.sourceAudit?.strongUnaccounted||[]).filter(r=>!ids.has(r.id));const rejected=(e.rejectedNeedsInspection||[]).filter(r=>!ids.has(r.id));
 book.manualDirectoryReview=decisions;book.sourceAudit.automaticNeedsReview=book.sourceAudit.needsReview;book.sourceAudit.needsReview=remaining.length>0||book.sourceAudit.repairMissing.length>0;book.sourceAudit.unresolvedSourceHeadings=remaining;
 book.automaticRejectedNeedsInspection=book.rejectedNeedsInspection;book.rejectedNeedsInspection=rejected.length;
 book.directoryStatus=book.sourceAudit.needsReview||rejected.length?'needs-review':book.sourceWarnings.length?'source-warning':'verified-structure';
 e.manualReview=decisions;e.unresolvedSourceHeadings=remaining;e.unresolvedRejectedHeadings=rejected;
 fs.writeFileSync(evidenceFile,JSON.stringify(e,null,2),'utf8');resolved+=decisions.length;
}
j.updatedAt=new Date().toISOString();fs.writeFileSync(file,JSON.stringify(j,null,2),'utf8');console.log(JSON.stringify({reviewed:resolved,remaining:j.books.filter(b=>b.directoryStatus==='needs-review').map(b=>b.name)}));
