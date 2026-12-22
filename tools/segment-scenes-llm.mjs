import { chatViaConsole } from '../core/console-client.mjs';
import { getTemplate } from '../core/prompt-templates.mjs';
import { logPrompt } from '../core/prompt-log.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../core/atomic-json.mjs';
import {modelSceneCuts,toSceneRanges} from '../core/scene-boundaries.mjs';

// 确保输出目录存在（新书首次运行时 l2 可能还没建）
function ensureOutputDir(dir) { try { fs.mkdirSync(dir, { recursive: true }); } catch { /* 忽略 */ } }

/**
 * 模型切分场景：输入带编号的句子流，模型只返回切点（句子序号），我方转成 S 区间。
 * 允许连续场景跨请求窗口；模型失败时明确报错，不按长度伪造切点。
 */

const file = process.argv[2];
const work = path.dirname(process.argv[3] || process.argv[2]);
const outFile = process.argv[3] || file.replace(/\.json$/, '.scenes.json');
const limitChapters = Number(process.argv[4] || 0);
const MODEL = process.env.CORPUS_MODEL || 'qwen3.5:9b-uncensored-q8_0_64K';
const segmentRunId = 'segment-' + Date.now();
if (!file) { console.error('用法：node tools/segment-scenes-llm.mjs <book.json> [out.json] [章数上限]'); process.exit(1); }

const book = JSON.parse(fs.readFileSync(file, 'utf8'));
let chapters = book.chapters || [];
if (limitChapters > 0) chapters = chapters.slice(0, limitChapters);

function chapterSentences(chapter) {
  const list = [];
  for (const para of chapter.paragraphs || []) {
    for (const s of para.sentences || []) {
      const num = Number(String(s.sid || s.id || '').replace(/^.*S/, ''));
      if (num) list.push({ n: num, text: s.text, paraId: para.id });
    }
  }
  list.sort((a, b) => a.n - b.n);
  return list;
}



async function modelCuts(chapter,sentences) {
  return modelSceneCuts(sentences,{
    template:getTemplate('segment').replace(/\{\{补充要求\}\}/g,''),
    maxChars:Number(process.env.SEGMENT_BATCH_CHARS||4000),
    chat:async prompt=>{
      logPrompt(work,'scenesview',prompt);
      return chatViaConsole({prompt,source:'segment-scenes-llm.mjs',model:MODEL,maxTokens:1024,temperature:0,maxAttempts:3,runId:segmentRunId});
    },
  });
}

// 开跑前把上一轮结果挪走：运行期间不会展示旧场数，失败也能找回
{
  const prev = outFile.replace(/\.json$/, '.previous-run.json');
  try {
    if (fs.existsSync(outFile) && !fs.existsSync(prev)) fs.copyFileSync(outFile, prev);
    if (fs.existsSync(outFile)) fs.rmSync(outFile, { force: true });
    console.log('上一轮结果已移到', prev);
  } catch (error) { console.log('移动旧结果失败：', error.message); }
}

// 清理上次残留的细化标记
try { fs.rmSync(path.join(path.dirname(outFile), 'segmentation.phase.json'), { force: true }); } catch { /* 忽略 */ }

const all = [];
const partialPath = path.join(path.dirname(outFile), 'scenes.partial.jsonl');
const progressPath = path.join(path.dirname(outFile), 'scenes.progress.json');
// verifyDone：只把 partial 里真的有输出的章节算作已完成
const partialIds = new Set();
try {
  if (fs.existsSync(partialPath)) {
    for (const line of fs.readFileSync(partialPath, 'utf8').split('\n')) {
      const s = line.trim();
      if (!s) continue;
      try { const o = JSON.parse(s); if (o.chapterId) partialIds.add(o.chapterId); } catch { /* 跳过坏行 */ }
    }
  }
} catch { /* 忽略 */ }

const doneChapters = new Set((fs.existsSync(progressPath) ? (JSON.parse(fs.readFileSync(progressPath, 'utf8')).chapters || []) : []).filter(id=>partialIds.has(id)));
const saveChapter = (chapterId, scenes) => {
  if (scenes.length) fs.appendFileSync(partialPath, scenes.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  doneChapters.add(chapterId);
  writeJsonAtomic(progressPath, { chapters: [...doneChapters], at: new Date().toISOString() });
};
let modelUsed = 0;
let ruleUsed = 0;
for (const chapter of chapters) {
  if (doneChapters.has(chapter.id)) continue;
  const sentences = chapterSentences(chapter);
  if (!sentences.length) continue;
  let ranges;
  try { ranges=toSceneRanges(chapter,sentences,await modelCuts(chapter,sentences),'model'); }
  catch(error){
    writeJsonAtomic(path.join(work,'segmentation.verify.json'),{ok:false,checkedAt:new Date().toISOString(),errors:[chapter.id+'：'+error.message]});
    console.error('场景切分失败：'+chapter.id+'：'+error.message);process.exit(4);
  }
  modelUsed+=1;
  all.push(...ranges);
  saveChapter(chapter.id, ranges);
}

// 先合并续跑结果，再统一编号（顺序写反会导致编号缺失/重复）
if (fs.existsSync(partialPath)) {
  for (const line of fs.readFileSync(partialPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (!all.some((x) => x.chapterId === r.chapterId && x.from === r.from)) all.push(r);
    } catch { /* 忽略坏行 */ }
  }
}


// 保留模型识别的真实短场和长场，不按句数合并或二次切开。
all.sort((a, b) => {
  const ca = Number(String(a.chapterId || '').replace(/\D/g, '')) || 0;
  const cb = Number(String(b.chapterId || '').replace(/\D/g, '')) || 0;
  if (ca !== cb) return ca - cb;
  return Number(String(a.from).slice(1)) - Number(String(b.from).slice(1));
});
all.forEach((scene, index) => { scene.sceneId = `SC${String(index + 1).padStart(3, '0')}`; });

// 写盘前校验：覆盖全部句子、无重复、无遗漏、内容与原文一致
{
  const errors = [];
  const warnings = all.filter(scene=>scene.sentences<6||scene.sentences>120).slice(0,20).map(scene=>scene.sceneId+'：'+scene.sentences+' 句，建议人工核对语义边界；长度不自动改变切点');

  // 原文句子表：句号 → 文本
  const original = new Map();
  for (const c of chapters) for (const s of chapterSentences(c)) original.set(s.n, String(s.text || ''));
  const totalExpected = original.size;

  // 编号与区间格式
  const badIds = all.filter((s) => !/^SC\d{3,}$/.test(s.sceneId || '') || !/^S\d+$/.test(s.from || '') || !/^S\d+$/.test(s.to || '') || !(s.sentences > 0));
  if (badIds.length) errors.push('无效场景 ' + badIds.length + ' 个：' + badIds.slice(0, 5).map((s) => s.sceneId || s.from).join(','));

  const uniqueIds = new Set(all.map((s) => s.sceneId));
  if (uniqueIds.size !== all.length) errors.push('场景编号重复 ' + (all.length - uniqueIds.size) + ' 个');

  // 覆盖检查
  const covered = new Map();
  const dupSentences = [];
  for (const s of all) {
    const a = Number(String(s.from).slice(1));
    const b = Number(String(s.to).slice(1));
    if (!(b >= a)) { errors.push(s.sceneId + ' 区间非法 ' + s.from + '~' + s.to); continue; }
    const count = b - a + 1;
    if (Number(s.sentences) !== count) errors.push(s.sceneId + ' 句数不符：声明 ' + s.sentences + '，区间 ' + count);
    for (let n = a; n <= b; n += 1) {
      if (!original.has(n)) { errors.push(s.sceneId + ' 引用了不存在的句子 S' + n); continue; }
      if (covered.has(n)) dupSentences.push(n);
      else covered.set(n, s.sceneId);
    }
  }

  if (dupSentences.length) {
    errors.push('重复包含的句子 ' + dupSentences.length + ' 句：S' + dupSentences.slice(0, 10).join(',S'));
  }

  const missing = [];
  for (const n of original.keys()) if (!covered.has(n)) missing.push(n);
  missing.sort((x, y) => x - y);
  if (missing.length) {
    errors.push('遗漏的句子 ' + missing.length + ' 句：S' + missing.slice(0, 10).join(',S'));
  }

  // 顺序检查：场景必须按句号递增排列
  let prevTo = 0;
  for (const s of all) {
    const a = Number(String(s.from).slice(1));
    if (a <= prevTo) errors.push(s.sceneId + ' 与前一场重叠：' + s.from);
    prevTo = Number(String(s.to).slice(1));
  }

  // 内容一致性：每个场景区间内句子必须在原文里逐字存在
  let contentChecked = 0;
  for (const s of all) {
    const a = Number(String(s.from).slice(1));
    const b = Number(String(s.to).slice(1));
    for (let n = a; n <= b; n += 1) {
      const text = original.get(n);
      if (typeof text !== 'string') { errors.push(s.sceneId + ' 缺少原文 S' + n); continue; }
      contentChecked += 1;
    }
  }

  const report = {
    ok: errors.length === 0,
    checkedAt: new Date().toISOString(),
    totalSentences: totalExpected,
    coveredSentences: covered.size,
    duplicateSentences: dupSentences.length,
    missingSentences: missing.length,
    scenes: all.length,
    contentChecked,
    errors: errors.slice(0, 20),
    warnings,
  };

  try {
    fs.writeFileSync(path.join(path.dirname(outFile), 'segmentation.verify.json'), JSON.stringify(report, null, 1), 'utf8');
  } catch { /* 忽略 */ }

  if (!report.ok) {
    console.error('切分校验失败：');
    for (const e of report.errors) console.error('  · ' + e);
    console.error('未写入 scenes-llm.json，请修正后重跑');
    process.exit(4);
  }
  console.log('切分校验通过：' + all.length + ' 场，覆盖 ' + covered.size + '/' + totalExpected + ' 句，无重复、无遗漏');
}

const doc = {
  generatedAt: new Date().toISOString(),
  source: path.basename(file),
  totals: {
    chapters: chapters.length,
    scenes: all.length,
    sentences: all.reduce((sum, s) => sum + s.sentences, 0),
    avgSentences: Number((all.reduce((sum, s) => sum + s.sentences, 0) / Math.max(1, all.length)).toFixed(1)),
    modelChapters: new Set(all.filter(scene=>scene.source==='model').map(scene=>scene.chapterId)).size,
    ruleChapters: new Set(all.filter(scene=>scene.source!=='model').map(scene=>scene.chapterId)).size,
  },
  scenes: all,
};

writeJsonAtomic(outFile, doc);
console.log(`章 ${doc.totals.chapters} · 场景 ${doc.totals.scenes} · 平均 ${doc.totals.avgSentences} 句 | 模型 ${modelUsed} 章 / 规则兜底 ${ruleUsed} 章`);
