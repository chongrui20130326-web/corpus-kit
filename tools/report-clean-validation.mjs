import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const file = path.resolve(process.argv[2]);
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const { result, source, expected } = data;
const dir = path.dirname(file);
const chapters = result.chapters || [];
const missing = expected.filter((e) => !chapters.some((c) => c.raw === e.line));
const extra = chapters.filter((c) => !expected.some((e) => e.line === c.raw));
const numbers = chapters.filter((c, index) => c.number !== index + 1);
const modelCount = chapters.filter((c) => c.source === 'model').length;
const supplementary = (result.sections || []).filter((s) => s.kind !== 'chapter');
const history = fs.readdirSync(dir).filter((name) => /^\d{4}-.*\.json$/.test(name)).map((name) => {
  const d = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); const c = d.result?.chapters || [];
  return { name, chapters: c.length, missing: d.expected.filter((e) => !c.some((r) => r.raw === e.line)).length, extra: c.filter((r) => !d.expected.some((e) => e.line === r.raw)).length, directory: d.result?.cleanDoc?.['目录']?.length || 0 };
});
const promptFiles = ['clean-chapters.prompt','clean-chapter-review.prompt','clean-supplementary.prompt'];
const prompts = promptFiles.map((name) => ({ name, text: fs.readFileSync(path.join('prompts',name),'utf8') }));
fs.writeFileSync(path.join(dir,'final-prompts.json'),JSON.stringify(prompts,null,2));
fs.writeFileSync(path.join(dir,'final-cleaned.txt'),result.structuredText || result.structured);
fs.writeFileSync(path.join(dir,'final-cleaned.json'),JSON.stringify(result.cleanDoc,null,2));
const digest = crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex');
const markdown = `# 小说清洗实测报告\n\n测试集：${source}\n\n原文件 SHA256：${digest}\n\n本地模型：qwen3.5:9b-uncensored-q8_0_64K，经模型控制台调用 LocalAI。\n\n## 最终结果\n\n- 书名：${result.bookName}\n- 正文章节：${chapters.length}/${expected.length}\n- 模型确认章节：${modelCount}\n- 漏认：${missing.length}；误认：${extra.length}；章号错误：${numbers.length}\n- 附属篇目：${supplementary.map((s)=>s.raw).join('、')}\n- 目录项目：${result.cleanDoc['目录'].length}\n\n章节判定和二次剔除均来自真实本地模型输出，没有用本书的章节清单硬编码补齐。验证基准按源文件逐项核对。Prompt 中不包含本书书名、人物或目标章节数量；它们处理编号格式、正文列表层级、前后文、书名证据和定位 ID。\n\n## 调整记录\n\n| 运行文件 | 正文章节 | 漏认 | 误认 | 目录项 |\n|---|---:|---:|---:|---:|\n${history.map((h)=>`| ${h.name} | ${h.chapters} | ${h.missing} | ${h.extra} | ${h.directory} |`).join('\n')}\n\n## 章节逐项核对\n\n| 源文件行号 | 原始标题 | 识别编号 | 来源 |\n|---:|---|---:|---|\n${expected.map((e)=>{const c=chapters.find((r)=>r.raw===e.line);return `| ${e.lineNo} | ${e.line} | ${c?.number??'缺失'} | ${c?.source||''} |`}).join('\n')}\n\n## 相关修复\n\n- 将章节识别放到清洗改写标题之前，防止正文报告条目先被规则伪装成章标题。\n- 复核阶段使用 L 前缀的字符串定位 ID，避免章号与原文行号混淆。\n- 保留原标题和原章号，前言后记单独识别，不占正文章号。\n- 编号段落按章节边界切开；导入时按章句号范围取交集，并保留 frontMatter。\n\n仅本测试集已经做了真实模型回归，不能据此断言任意书稿都能百分之百识别。原文中的字词按原稿保留，不依据外部版本纠错。\n`;
let report = markdown;
const importFile = path.join(dir, 'import-report.json');
if (fs.existsSync(importFile)) {
  const imported = JSON.parse(fs.readFileSync(importFile, 'utf8'));
  report += `\n## 实际 API 编号与导入复核\n\n- 导入正文章节：${imported.importedChapters}\n- 清洗后文本编号覆盖率：${imported.numberingCoverage.ratio * 100}%\n- 导入正文句子：${imported.importedSentences}/${imported.bodySentences}\n- 漏句：${imported.lostSentences}；重复句号：${imported.duplicateSentenceIds}\n- 导入路径：${imported.work}\n`;
}
fs.writeFileSync(path.join(dir,'REPORT.md'),report);
console.log(JSON.stringify({bookName:result.bookName,chapters:chapters.length,modelCount,missing:missing.length,extra:extra.length,numberErrors:numbers.length,directory:result.cleanDoc['目录'].length,report:path.join(dir,'REPORT.md')},null,2));
if(missing.length||extra.length||numbers.length||modelCount!==expected.length)process.exitCode=1;
