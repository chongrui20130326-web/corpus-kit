import test from 'node:test';
import assert from 'node:assert/strict';
import {profileHeadings,parseSourceHeading} from '../tools/clean-number/heading-profile.mjs';
import {buildStructuredIndex} from '../tools/clean-number/structured-index.mjs';

test('a closed chapter wrapper ends the heading before the first body sentence',()=>{
 for(const [source,title,tail] of [['【第1章 雨夜】街灯映在水面上。','雨夜','街灯映在水面上。'],['[第二章 归来]他推开了门。','归来','他推开了门。'],['《星海》【第三章 远行】列车开动了。','远行','列车开动了。']]){
  const row=profileHeadings(source).rows[0];assert.equal(row.title,title);assert.equal(source.slice(row.end),tail);assert.equal(source.slice(row.start,row.end),row.raw);
 }
});

test('a publication date is retained outside the title rather than becoming a volume name',()=>{
 const source='2026年3月4日 【第8章 雨夜】街灯映在水面上。',row=profileHeadings(source).rows[0];
 assert.equal(row.volumeLabel,'');assert.equal(row.sourceDate,'2026年3月4日');assert.equal(row.title,'雨夜');assert.equal(source.slice(row.end),'街灯映在水面上。');assert.equal(source.slice(0,row.start).trim(),'2026年3月4日');
});

test('a short narrative sentence glued to a title requires boundary review even below 100 characters',()=>{
 const row=parseSourceHeading('第一章 归来他提着行李推开屋门，发现屋里摆着一封没有署名的信。');
 assert.ok(row);assert.equal(row.needsBoundaryRepair,true);
 assert.equal(parseSourceHeading('第2章 为什么！').needsBoundaryRepair,false);
});

test('boundary repairs retain the story tail and keep only the exact source heading in the directory',async()=>{
 const source='第一章 归来他提着行李推开屋门，发现屋里摆着一封没有署名的信。\n第二章 出发\n后续故事。';
 const result=await buildStructuredIndex(source,'星海','local',async input=>({content:input.source==='clean-structure-repair'?JSON.stringify({rows:[{id:profileHeadings(source).rows[0].id,headings:['第一章 归来']}]}):input.source==='clean-structure-strategy'?'{"families":["chapter-章"]}':'{"reject":[]}'}));
 assert.equal(result.chapters[0].title,'归来');assert.ok(!result.cleanDoc.目录[0].includes('提着行李'));assert.ok(result.cleanDoc.正文.includes('他提着行李推开屋门，发现屋里摆着一封没有署名的信。'));
});
