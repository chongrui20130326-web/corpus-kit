import {profileHeadings} from './clean-number/heading-profile.mjs';
const compact=s=>String(s||'').replace(/[\s\u200b\uFEFF]/g,'');
const marker=/第\s*[\d零〇一二三四五六七八九十百千万两廿卅\s]{1,32}?[章回折]/g;
const metadata=/(?:https?:|www\.|求票|月票|推荐票|订阅|收藏|本站|更新|作者|广告|章节内容开始)/i;
export function auditSourceIntegrity(source,result){
 const body=compact(result.cleanDoc?.正文);const lines=source.split('\n');const standalone=new Set(lines.map(s=>s.trim()));const prefixes=[];const counts=new Map();
 for(let index=0;index<lines.length;index++){const line=lines[index].trim();const match=[...line.matchAll(marker)][0];if(!match||match.index===0)continue;const text=line.slice(0,match.index).trim();if(compact(text).length<4||!/[\p{L}]/u.test(text)||metadata.test(text)||/^(?:正文|卷[\d一二三四五六七八九十百千万]+|第[\d一二三四五六七八九十百千万\s]+[卷部集篇])/.test(text.replace(/^[\[【(（]\s*/,''))||standalone.has(text))continue;prefixes.push({index,text});counts.set(text,(counts.get(text)||0)+1);}
 const metadataChanges=[];
 const lostPrefixes=prefixes.filter(p=>{
  if(counts.get(p.text)!==1)return false;
  const narrative=p.text.replace(/[（(]未完待续[\s\S]*$/,'').trim();
  if(body.includes(compact(narrative)))return false;
  const line=lines[p.index];
  if(/^(?:PS[:：]|P\.S\.|上一章|这[是章]|今天|明天|各位|兄弟|继续|有事|本来|三天写|大年|龟速|嗷|我|承诺|两连更|今[日曰]|第二更|熬夜)/i.test(p.text)&&/(?:写|码字|更|章|冲榜|月票|订阅|支持|请假)/.test(line)){metadataChanges.push(p);return false;}
  return true;
 });
 const lostRepairTails=[];for(const repair of result.chapterValidation?.repairs||[]){if(!repair.headings?.length)continue;const last=repair.headings.at(-1);const position=repair.line.lastIndexOf(last);const tail=repair.line.slice(position+last.length);if(compact(tail).length>=4&&!metadata.test(tail)&&!body.includes(compact(tail)))lostRepairTails.push({id:repair.id,text:tail});}
 const profile=profileHeadings(source);const accounted=new Set([...(result.sections||[]).map(r=>r.id),...(result.chapterValidation?.structuralExclusions||[]).map(r=>r.id),...(result.chapterValidation?.duplicateHeadings||[]).map(r=>r.id)]);
 const semanticPositions=new Set((result.sections||[]).filter(r=>!r.id&&Number.isInteger(r.index)).map(r=>r.index));
 const rejected=new Set((result.chapterValidation?.rejected||[]).map(r=>r.id));
 const strongUnaccounted=profile.rows.filter(r=>!r.duplicateOf&&!r.structuralRole&&!accounted.has(r.id)&&!semanticPositions.has(r.index)&&r.unit&&['章','回','折'].includes(r.unit)&&r.raw.length<=85&&!/[。]/.test(r.raw)).map(r=>({id:r.id,index:r.index,line:r.raw,modelRejected:rejected.has(r.id)}));
 const repairMissing=[];const duplicateIds=new Set((result.chapterValidation?.duplicateHeadings||[]).map(r=>r.id));
 for(const repair of result.chapterValidation?.repairs||[])for(const location of repair.locations||[])if(!accounted.has(location.id)&&!duplicateIds.has(location.id))repairMissing.push({id:location.id,line:location.raw,source:'model-repaired-boundary'});
 return {prefixChecks:prefixes.length,metadataChanges,lostPrefixes,lostRepairTails,strongUnaccounted,repairMissing,needsReview:strongUnaccounted.length>0||repairMissing.length>0};
}
