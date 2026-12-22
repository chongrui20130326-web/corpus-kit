import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSourceHeading, profileHeadings, chineseOrdinal } from '../tools/clean-number/heading-profile.mjs';

test('source heading profiles understand volume names, part prefixes and spaced numbers', () => {
  for (const [text,number,title] of [['第一卷 七玄门风云 第三章 青牛镇',3,'青牛镇'],['怒海潜沙 第四章 海底',4,'海底'],['1  寂寞、凄落而幽美的歌',1,'寂寞、凄落而幽美的歌'],['第 一 章 初见',1,'初见'],['第12章 为什么！',12,'为什么！']]) {
    const row=parseSourceHeading(text); assert.ok(row,text); assert.equal(row.number,number); assert.equal(row.title,title);
  }
  assert.equal(parseSourceHeading('第二回合就不同了。'),null);
});
test('abbreviated Chinese ordinal forms are parsed without changing the source title', () => {
  for(const [value,n] of [['百四八',148],['百五十',150],['二九一',291],['廿一',21],['卅九',39],['壹佰零贰',102],['一千二百三十四',1234]])assert.equal(chineseOrdinal(value),n,value);
  assert.equal(parseSourceHeading('第百四八折').number,148);
});
test('embedded source headings are found without losing preceding prose', () => {
  const text='《星海》\n正文在这里结束。第三章 天宫遗址\n\n新一章正文。';
  const p=profileHeadings(text); const row=p.rows.find(r=>r.number===3);
  assert.ok(row); assert.equal(row.raw,'第三章 天宫遗址'); assert.equal(text.slice(row.start,row.end),row.raw); assert.ok(row.embedded);
});
test('adjacent duplicate titles are distinguished from a chapter number reused after real prose', () => {
  const p=profileHeadings('第一章 初见\n\n第一章 初见\n\n长篇正文。\n\n第一章 归来\n\n正文。');
  assert.equal(p.duplicates.length,1); assert.equal(p.rows.filter(r=>!r.duplicateOf).length,2);
});
test('a run of duplicate header copies resolves every removed copy to the final source heading',()=>{
 const p=profileHeadings('第一章 初见\n第一章 初见\n第一章 初见\n正文。');
 assert.equal(p.duplicates.length,2);assert.equal(p.duplicates[0].kept,p.rows[2].id);
});
test('multiple titles glued on one source line retain both original heading spans',()=>{
 const source='正文。第191章 进入紫山第192章 神王姜太虚\n后文。';const p=profileHeadings(source);
 assert.deepEqual(p.rows.map(r=>r.number),[191,192]);assert.deepEqual(p.rows.map(r=>source.slice(r.start,r.end).trim()),['第191章 进入紫山','第192章 神王姜太虚']);
});
test('adjacent title copies with identical names but inconsistent source numbers are one body boundary',()=>{
 const p=profileHeadings('第一百三十九章 伴生紫晶源\n\n第一百三十六章 伴生紫晶源\n正文。');assert.equal(p.duplicates.length,1);assert.equal(p.rows.at(-1).number,136);
});
test('a section number in a chapter subtitle stays part of that chapter title',()=>{
 const p=profileHeadings('第12章 灰狐第三节\n正文。');assert.equal(p.rows.length,1);assert.equal(p.rows[0].number,12);assert.equal(p.rows[0].title,'灰狐第三节');
});
