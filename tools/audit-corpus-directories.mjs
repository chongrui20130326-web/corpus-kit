import fs from 'node:fs';
import path from 'node:path';
import {decodeNovel} from './clean-number/clean-core/encoding.mjs';
import {normalizeNovelContent} from './clean-number/source-text.mjs';
import {profileHeadings} from './clean-number/heading-profile.mjs';

const root=path.resolve('out/corpus-validation');const journal=JSON.parse(fs.readFileSync(path.join(root,'journal.json'),'utf8'));const reports=[];
for(const book of journal.books){
 if(book.revision!==journal.revision||book.status!=='passed')continue;
 const result=JSON.parse(fs.readFileSync(path.join(book.dir,'result.json'),'utf8'));
 const normalized=normalizeNovelContent(decodeNovel(fs.readFileSync(book.source)).text);const profile=profileHeadings(normalized);
 const accounted=new Set([...(result.sections||[]).map(r=>r.id),...(result.chapterValidation?.rejected||[]).map(r=>r.id),...(result.chapterValidation?.structuralExclusions||[]).map(r=>r.id),...(result.chapterValidation?.duplicateHeadings||[]).map(r=>r.id),...(book.manualDirectoryReview||[]).map(r=>r.id)]);
 const semanticPositions=new Set((result.sections||[]).filter(r=>!r.id).map(r=>r.index));
 const missing=profile.rows.filter(r=>!r.duplicateOf&&!r.structuralRole&&!accounted.has(r.id)&&!semanticPositions.has(r.index)&&['章','回','折'].includes(r.unit)&&r.raw.length<=70&&!/[。！？!?，,：“”]/.test(r.raw));
 const retainedSuspicious=result.chapters.filter(r=>(r.embedded||r.family==='prefixed-chapter'||!r.unit)&&/[。！？!?]$/.test(r.raw));
 const parentChapters=result.chapters.filter((r,i,all)=>all[i+1]&&all[i+1].start-r.end<80&&all[i+1].unit!==r.unit);
 const report={name:book.name,chapters:book.chapters,unaccountedStrong:missing.map(r=>({id:r.id,line:r.raw,before:r.before,after:r.after})),retainedNarrative:retainedSuspicious.map(r=>({id:r.id,line:r.raw})),rejectedNeedsInspection:book.rejectedNeedsInspection,sourceWarnings:book.sourceWarnings,parentNodes:parentChapters.length};
 reports.push(report);console.log(JSON.stringify({name:report.name,chapters:report.chapters,unaccounted:report.unaccountedStrong.length,retainedNarrative:report.retainedNarrative.length,rejectedReview:report.rejectedNeedsInspection,parentNodes:report.parentNodes,sourceWarnings:report.sourceWarnings.length}));
}
fs.writeFileSync(path.join(root,'directory-audit.json'),JSON.stringify(reports,null,2));
