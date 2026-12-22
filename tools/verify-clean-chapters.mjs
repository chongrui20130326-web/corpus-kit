import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { collectChapterCandidates, buildChapterIndex } from './clean-number/chapter-index.mjs';
import { createCleanNumberTool } from './clean-number/service.mjs';
import { decodeNovel } from './clean-number/clean-core/encoding.mjs';
const source = process.argv[2];
const base = process.argv[3] || 'http://127.0.0.1:4175';
if (!source) throw new Error('请提供测试文本路径');
const decoded = decodeNovel(fs.readFileSync(source));
const content = decoded.text;
const expected = content.split(/\r?\n/).map((line, index) => ({ line, lineNo: index + 1 })).filter(({ line }) => /^(?:\d{1,3}[.．]\s*\S|(?:(?:卷[\d一二三四五六七八九十百千零两]+|第[\d一二三四五六七八九十百千零两]+[卷部])\s+)?第[\d一二三四五六七八九十百千零两]+章)/.test(line) && line.length < 90);
const dir = path.resolve('out', 'clean-validation'); fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
console.log(JSON.stringify({ started: stamp, source, expectedChapters: expected.length, candidates: collectChapterCandidates(content).length, base }));
let result; let status; const modelTrace = [];
const chat = async (input) => {
  if (process.argv.includes('--resume-model-results')) {
    const records = fs.readFileSync('console-log.jsonl', 'utf8').trim().split('\n').map(JSON.parse);
    const hit = records.findLast((r) => r.status === 'ok' && r.source === input.source && r.prompt === input.prompt && r.model === input.model && r.maxTokens === input.maxTokens);
    if (hit) { modelTrace.push({ id: hit.id, source: input.source, reused: true }); console.log(JSON.stringify({ phase: input.source, reused: hit.id })); return hit; }
  }
  const response = await fetch(base + '/api/console/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  const data = await response.json(); if (!data.ok) throw new Error(data.error);
  modelTrace.push({ id: data.id, source: input.source, reused: false }); console.log(JSON.stringify({ phase: input.source, id: data.id })); return data;
};
if (process.argv.includes('--resume-model-results') && !process.argv.includes('--outline')) {
  result = await createCleanNumberTool({root:dir,modelConsole:{chat}}).clean({name:path.basename(source),content,ai:!process.argv.includes('--rules')}); status=200;
} else if (process.argv.includes('--outline')) {
  const index = await buildChapterIndex(content.replace(/\r\n?/g, '\n'), path.basename(source, '.txt'), 'qwen3.5:9b-uncensored-q8_0_64K', async (input) => {
    return chat(input);
  });
  result = { ok: true, ...index, chapterWarnings: index.warnings, chapterValidation: index.validation }; status = 200;
} else {
  // Node fetch 的默认响应头超时是 5 分钟，长篇整本清洗使用原生 HTTP 保留长连接。
  const response = await new Promise((resolve, reject) => {
    const url = new URL(base + '/api/clean/run');
    const request = (url.protocol === 'https:' ? https : http).request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(7200000) }, (incoming) => {
      let body = ''; incoming.setEncoding('utf8'); incoming.on('data', (chunk) => { body += chunk; }); incoming.on('error', reject);
      incoming.on('end', () => { try { resolve({status:incoming.statusCode,data:JSON.parse(body)}); } catch(error) { reject(error); } });
    });
    request.on('error', reject); request.end(JSON.stringify({ name: path.basename(source), content, ai: !process.argv.includes('--rules') }));
  });
  result = response.data; status = response.status;
}
const file = path.join(dir, stamp + '.json');
fs.writeFileSync(file, JSON.stringify({ source, encoding:decoded.encoding, expected, result, modelTrace }, null, 2));
const chapters = result.chapters || [];
const recognized = new Set(chapters.map((c) => c.raw?.trim()));
const missing = expected.filter((e) => !recognized.has(e.line.trim()));
const extra = chapters.filter((c) => !expected.some((e) => e.line.trim() === c.raw?.trim()));
console.log(JSON.stringify({ status, ok: result.ok, bookName: result.bookName, chapters: chapters.length, missing: missing.map((x) => x.line), extra: extra.map((x) => x.raw), supplementary: result.sections?.filter((s) => s.kind !== 'chapter').map((s) => s.raw), tocPreview: result.cleanDoc?.['目录']?.slice(0,3).concat(result.cleanDoc?.['目录']?.slice(-3)), warnings: result.chapterWarnings, file, error: result.error }, null, 2));
if (!result.ok || missing.length || extra.length) process.exitCode = 1;
