import test from 'node:test';import assert from 'node:assert/strict';
import {numberText} from '../tools/clean-number/number.mjs';
import {profileHeadings,refreshDuplicateHeadings} from '../tools/clean-number/heading-profile.mjs';
import {runClean} from '../tools/clean-number/clean-core/pipeline.mjs';
import {repairCompoundHeadings} from '../tools/clean-number/heading-repair.mjs';
import {auditSourceIntegrity} from '../tools/corpus-source-audit.mjs';
import {buildStructuredIndex} from '../tools/clean-number/structured-index.mjs';
import {normalizeNovelContent} from '../tools/clean-number/source-text.mjs';
import {restoreStructuralHeadings} from '../tools/clean-number/structural-restore.mjs';
import {createCleanNumberTool} from '../tools/clean-number/service.mjs';
import {askJson} from '../tools/clean-number/model-json.mjs';

test('a leading body quote cannot change the confirmed chapter title',()=>{
 const heading='《星海》（第2章） 夜航';const source=heading+'\n”他醒来了。';const n=numberText(source,{chapterHeadings:[heading]});
 assert.equal(n.totals.chapters,1);assert.equal(n.chapters[0].title,heading);assert.equal(n.coverage.ratio,1);
});
test('exercise sentences and author update references stay outside the directory',()=>{
 const p=profileHeadings('第一章 起点\n正文。\n第四节，侧踢运动。”\n第九节，跳跃运动。一二三四……”\n第一章，9点会再发一章，然后零点又有一章。）\n第二章 返航\n正文。');
 assert.equal(p.rows.filter(r=>!r.structuralRole).length,2);
});
test('cleaning a mixed story and author note preserves the complete story',async()=>{
 const story='他闻到了芬芳，而后跳进泉水。';
 for(const tail of ['第二章到了，呼唤月票！','（未完待续，请订阅）']){
  const r=await runClean({buffer:Buffer.from(story+tail),name:'test.txt',options:{ai:false}});
  assert.ok(r.text.includes(story));assert.ok(!r.text.includes(tail));
 }
});
test('repair retries altered model substrings before mutating source positions',async()=>{
 const source='第一章长夜'+'他停下了脚步。'.repeat(20),p=profileHeadings(source);let calls=0;
 await repairCompoundHeadings(source,p,'local',async()=>({content:JSON.stringify({rows:[{id:p.rows[0].id,headings:[++calls===1?'第一章长晚':'第一章长夜']}]})}));
 assert.equal(calls,2);assert.equal(source.slice(p.rows[0].start,p.rows[0].end),'第一章长夜');
});
test('source audit distinguishes removed publication suffix from lost prose',()=>{
 const source='他离开了。（未完待续，第二章 归来';const r={cleanDoc:{正文:'他离开了。\n第二章 归来'},sections:[]};
 assert.equal(auditSourceIntegrity(source,r).lostPrefixes.length,0);
 r.cleanDoc.正文='第二章 归来';assert.equal(auditSourceIntegrity(source,r).lostPrefixes.length,1);
});

test('words that also occur in website notices remain valid chapter titles',()=>{
 const source=['第一章 初见','第二章 屏蔽天机','第三章 上传数据','第四章 书城重逢'].map(s=>s+'\n'+'他走在路上。'.repeat(60)).join('\n');
 assert.equal(profileHeadings(source).rows.filter(r=>!r.structuralRole).length,4);
});
test('quoted questions remain legitimate standalone section titles',()=>{
 const source=['第1节 初见','第2节 “为什么？”','第3节 重逢','第4节 终点'].map(s=>s+'\n'+'他走在路上。'.repeat(60)).join('\n');
 assert.equal(profileHeadings(source).rows.filter(r=>!r.structuralRole).length,4);
});
test('first person narration and a publication phrase quoted inside the story survive cleaning',async()=>{
 for(const source of ['我关上门。请记住，这里发生的一切都是真的。','我望着石碑。未完待续四个字像诅咒一样刻在上面。','他拿起那张纸。（未完待续）几个字已经褪色，却仍能辨认。']){
  const result=await runClean({buffer:Buffer.from(source),name:'test.txt',options:{ai:false}});assert.equal(result.text.trim(),source);
 }
});
test('a model cannot turn a numbered chapter into a volume or rename the whole book to its first part',async()=>{
 const source='七星古城\n1、初见\n正文。\n2、归来\n正文。\n3、终点\n正文。\n4、后会\n正文。';
 const result=await buildStructuredIndex(source,'星海','local',async input=>({content:input.source==='clean-structure-strategy'?'{"bookName":"七星古城","families":["number-punctuation"]}':JSON.stringify({reject:[],special:[{id:'L1C0',kind:'volume'}]})}));
 assert.equal(result.bookName,'星海');assert.equal(result.chapterCount,4);assert.equal(result.validation.ignoredSpecial.length,1);
});
test('model-added whitespace is uniquely aligned to the exact source heading',async()=>{
 const source='第138章弯弓'+'他停下了脚步。'.repeat(20),p=profileHeadings(source);
 const repairs=await repairCompoundHeadings(source,p,'local',async()=>({content:JSON.stringify({rows:[{id:p.rows[0].id,headings:['第 138 章弯弓']}]})}));
 assert.equal(p.rows[0].raw,'第138章弯弓');assert.deepEqual(repairs[0].sourceAlignedHeadings,[{model:'第 138 章弯弓',source:'第138章弯弓'}]);
});
test('a labelled source TOC with decorated subtitles is separate from bare numbered body headers',()=>{
 const source='目录\n【第1折 灯火】\n【第2折 风起】\n【第3折 夜雨】\n版权说明。\n'+[1,2,3].map(n=>'第'+n+'折\n'+'故事。'.repeat(100)).join('\n');
 const p=profileHeadings(source);assert.equal(p.rows.filter(r=>r.structuralRole==='toc-entry').length,3);
});
test('a labelled TOC stops before the first body chapter even with only blank lines between them',()=>{
 const source='目录\n第1折 灯火\n第2折 风起\n第3折 夜雨\n\n'+[1,2,3].map(n=>'第'+n+'折\n'+'故事。'.repeat(100)).join('\n');
 const p=profileHeadings(source);assert.equal(p.rows.filter(r=>r.structuralRole==='toc-entry').length,3);assert.deepEqual(p.rows.filter(r=>!r.structuralRole).map(r=>r.number),[1,2,3]);
});
test('chapter references and number enumerations are not body boundaries',()=>{
 const source='他读完了第一章后，他便安坐桌旁，没有说过半句话。\n一千、五千、一万……\n十一、二十三、三十五、四十九，六十七、八十一……直至一百！';
 const p=profileHeadings(source);assert.ok(p.rows.every(r=>r.structuralRole));
});
test('fictional alliance leaders, newspaper subscriptions and travel passes are preserved',async()=>{
 for(const source of ['武林盟主走进门来。','他订阅了报纸，然后关上门。','我拿着月票走上公交车。']){
  const result=await runClean({buffer:Buffer.from(source),name:'test.txt',options:{ai:false}});assert.equal(result.text.trim(),source);
 }
});
test('a continuous real chapter glued to a vote request is repaired before note exclusion',()=>{
 const source='第980章 起点\n正文。\n他们再次出发第981章 渡劫求保底月票！\n正文。\n第982章 归来\n正文。';
 const row=profileHeadings(source).rows.find(r=>r.number===981);assert.equal(row.needsBoundaryRepair,true);assert.equal(row.structuralRole,undefined);
});
test('spaced website banners cannot become numbered chapters and are removed independently of prose',async()=>{
 const banner='八 零 电 子 书  w w w . 8  0 8 0 t x t . c  o m';const source='第一章 开门\n'+banner+'\n我走进门去。';
 assert.equal(profileHeadings(source).rows.find(r=>r.raw===banner).structuralRole,'site-banner');
 const r=await runClean({buffer:Buffer.from(source),name:'test.txt',options:{ai:false}});assert.ok(!r.text.includes(banner));assert.ok(r.text.includes('我走进门去。'));
});
test('HTML fragment navigation is not counted alongside the actual body headings',()=>{
 const source=normalizeNovelContent('第七章 夜航 第八章 归来\n<strong>第七章 夜航</strong>\n'+'故事。'.repeat(100)+'\n<strong>第八章 归来</strong>\n'+'故事。'.repeat(100));
 assert.ok(!source.includes('<strong>'));const p=profileHeadings(source);assert.equal(p.rows.filter(r=>r.structuralRole==='toc-entry').length,2);assert.deepEqual(p.rows.filter(r=>!r.structuralRole).map(r=>r.number),[7,8]);
});
test('an adjacent original title supplies the full boundary of its glued duplicate without model truncation',async()=>{
 const source='第138章 夜闯龙宫\n第138章夜闯龙宫说罢，他转身走了。'+'故事。'.repeat(60),p=profileHeadings(source);
 const repairs=await repairCompoundHeadings(source,p,'local',async()=>{throw Error('explicit duplicate title needs no model boundary guess');});
 assert.equal(repairs[0].source,'adjacent-source-title');assert.equal(p.rows[1].raw,'第138章夜闯龙宫');assert.equal(p.duplicates.length,1);assert.ok(source.slice(p.rows[1].end).startsWith('说罢，他转身走了。'));
});
test('website advertisements referring to a chapter are not extra chapter boundaries',()=>{
 const p=profileHeadings('为你提供最快的星海更新，第1041章归来免费。\n第1041章 归来\n正文。');assert.equal(p.rows[0].structuralRole,'site-chapter-reference');assert.equal(p.rows[1].structuralRole,undefined);
});
test('conflicting adjacent formal source headings are retained for source warnings instead of silently dropped',()=>{
 const p=profileHeadings('第九百一十六章 求道之法\n\n第874章 灵剑\n'+'正文。'.repeat(100));const selected=new Map();
 restoreStructuralHeadings(p.rows,selected);assert.equal(selected.size,2);assert.equal(selected.get(p.rows[0].id).raw,'第九百一十六章 求道之法');
});
test('an embedded repetition count followed only by a comma is not an empty-titled chapter',()=>{
 const p=profileHeadings('她说：「头一回没有这么多，第二回、第三回都有。」');assert.equal(p.rows[0].structuralRole,'quoted-chapter-mention');
});
test('decimal measurements are prose rather than a chapter number followed by a numeric title',()=>{
 assert.equal(profileHeadings('0.3秒后，他醒了。\n1.5公里外，灯火通明。').rows.length,0);
});
test('numbered prose lists inside monotonically numbered chapters retain their lower hierarchy',()=>{
 const main=Array.from({length:25},(_,i)=>`${i+50}、夜航\n${i===10?'1、这个组织不止一个。\n2、他们暂时保持合作。\n':''}${'故事。'.repeat(100)}`).join('\n');
 const p=profileHeadings(main);assert.equal(p.rows.filter(r=>r.structuralRole==='nested-numbered-prose').length,2);assert.equal(p.rows.filter(r=>!r.structuralRole).length,25);
});
test('cleaned directory and body headings share the same invisible-character normalization',async()=>{
 const source=[1,2,3,4].map(n=>`第${n}章  \u007f  混元　丹\n${'正文。'.repeat(100)}`).join('\n');
 const tool=createCleanNumberTool({modelConsole:{async chat(){return{content:'{"families":["chapter-章"]}'}}}});const result=await tool.clean({content:source,name:'星海.txt'});
 assert.equal(result.chapterCount,4);assert.ok(result.chapters.every(c=>result.cleanDoc.正文.includes(c.heading)));assert.ok(!result.cleanDoc.目录.join('').includes('\u007f'));
});
test('a model may confirm an entire short title while resolving a heuristic boundary candidate',async()=>{
 const source='第1章 归来（附之前断更原因）\n正文。\n第2章 夜航\n正文。',p=profileHeadings(source);assert.equal(p.rows[0].needsBoundaryRepair,true);
 await repairCompoundHeadings(source,p,'local',async()=>({content:JSON.stringify({rows:[{id:p.rows[0].id,headings:[p.rows[0].raw]}]})}));assert.equal(p.rows[0].needsBoundaryRepair,false);
});
test('an author correction referring to a missing chapter number is not a new source chapter',()=>{
 const p=profileHeadings('第437章 风起\n上一章应该是第438章，当时打错了，说一下。\n第439章 归来');assert.equal(p.rows[1].structuralRole,'author-chapter-correction');
});
test('numbered prose stays nested when the source skips a main chapter and mixes several list styles',()=>{
 const source=Array.from({length:25},(_,i)=>`${i===11?63:i+50}、夜航\n${i===10?'一，他缺乏经验。\n二、他仍在努力。\n1、第一种选择。\n2、第二种选择。\n一、另一个方案。\n二、最后一个方案。\n':''}${'故事。'.repeat(100)}`).join('\n');
 const p=profileHeadings(source);assert.equal(p.rows.filter(r=>r.structuralRole==='nested-numbered-prose').length,5);
});
test('author schedules and short update references between high numbered chapters are not volume resets',()=>{
 const source='第100章 夜航\n'+'故事。'.repeat(100)+'\n更新时间如下：\n第一章：中午12点\n第二章：傍晚18点\n第三章~~~~）\n第二章\n第101章 归来\n'+'故事。'.repeat(100);
 const p=profileHeadings(source);assert.deepEqual(p.rows.filter(r=>!r.structuralRole).map(r=>r.number),[100,101]);
 const reset=profileHeadings('第100章 旧卷\n'+'故事。'.repeat(100)+'\n第1章 新卷\n'+'故事。'.repeat(100)+'\n第2章 夜航\n'+'故事。'.repeat(100));assert.equal(reset.rows.filter(r=>!r.structuralRole).length,3);
});
test('bracketed volume names and combined source chapter numbers use the approved formal heading family',()=>{
 const p=profileHeadings('[第十卷 远航 第1517章 破阵！（第二更）\n正文。\n第1269章、第1270章 没有了家（两章合一）\n正文。');
 assert.equal(p.rows[0].family,'volume-chapter');assert.equal(p.rows[0].volumeLabel,'第十卷 远航');assert.equal(p.rows[2].family,'chapter-章');assert.equal(p.rows[2].number,1270);
});
test('a missing root JSON brace is closed without inventing field values or truncating the last array',async()=>{
 let calls=0;const value=await askJson(async()=>{calls++;return{content:'{"rows":[{"id":"L1","headings":["第989章 长夜（附说明）"]}]'};},{});
 assert.equal(calls,1);assert.deepEqual(value,{rows:[{id:'L1',headings:['第989章 长夜（附说明）']}]});
});
test('a long low-numbered author sentence between real chapters is not sent for chapter boundary repair',()=>{
 const p=profileHeadings('第267章 夜航\n'+'故事。'.repeat(100)+'\n他写到第三章。'+('喝酒之后我还要写。'.repeat(8))+'\n第268章 归来\n'+'故事。'.repeat(100));
 const row=p.rows.find(r=>r.number===3);assert.equal(row?.structuralRole,'in-chapter-update-reference');
});
test('plain decorative export markers do not invent a part name or require a separate heading family',()=>{
 for(const source of ['@第98章 一器破万法','## 第102章 预言成真']){const p=profileHeadings(source);assert.equal(p.rows[0].family,'chapter-章');assert.equal(p.rows[0].prefix,'');assert.equal(source.slice(p.rows[0].start,p.rows[0].end),p.rows[0].raw);}
});
test('a decorative bracket on a volume prefix is formatting rather than lost story prose',()=>{
 const audit=auditSourceIntegrity('[第十卷 远航 第1517章 破阵\n故事。',{cleanDoc:{正文:'《星海》（第1517章·第十卷 远航） 破阵\n故事。'},sections:[]});assert.equal(audit.lostPrefixes.length,0);
});
test('a repeated free-reading footer with no following story is not another chapter',()=>{
 const source='第1052章 空椅子\n'+'故事。'.repeat(100)+'\n第1052章 空椅子免费阅读.\n------------\n第1053章 夜航\n'+'故事。'.repeat(100);
 const p=profileHeadings(source);assert.equal(p.rows[1].structuralRole,'site-chapter-footer');assert.equal(p.rows[0].structuralRole,undefined);
});
test('completion notices are author references inside an established main chapter sequence',()=>{
 const source='第300章 夜航\n'+'故事。'.repeat(100)+'\n第三章完毕。\n第二章到，几分钟后还有\n第一章到\n第301章 归来\n'+'故事。'.repeat(100);
 assert.deepEqual(profileHeadings(source).rows.filter(r=>!r.structuralRole).map(r=>r.number),[300,301]);
});
test('a detached vote request cannot keep two copies of the same adjacent chapter',()=>{
 const heading='第97章 起点',source=heading+'（求推荐票）\n'+heading+'\n正文。';const start=source.lastIndexOf(heading);
 const rows=[{id:'a',raw:heading,number:97,unit:'章',title:'起点',start:0,end:heading.length},{id:'b',raw:heading,number:97,unit:'章',title:'起点',start,end:start+heading.length}];
 assert.equal(refreshDuplicateHeadings(source,rows).length,1);
});
test('abbreviated volume ordinals keep their volume context even when the prefix occurs once',()=>{
 const p=profileHeadings('六卷 通天灵宝 第一千八十五章 冰海妖影\n'+'故事。'.repeat(100)+'\n十一卷 真仙降世 第两千三百八十五章 天地二阵\n'+'故事。'.repeat(100));
 assert.ok(p.rows.every(r=>r.family==='volume-chapter'));const selected=new Map();restoreStructuralHeadings(p.rows,selected);assert.equal(selected.size,2);assert.equal(selected.get(p.rows[0].id).volumeLabel,'六卷 通天灵宝');
});
