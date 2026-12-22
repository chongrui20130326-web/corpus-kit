import fs from 'node:fs';
import path from 'node:path';
import { numberText } from './clean-number/number.mjs';
import { writeJsonAtomic } from '../core/atomic-json.mjs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('-') && !a.endsWith('.json'));
const outIndex = args.indexOf('-o');
const outFile = outIndex >= 0 ? args[outIndex + 1] : null;
const exIndex = args.indexOf('--examples');
let examples = [];
if (exIndex >= 0) { try { examples = JSON.parse(args[exIndex + 1]); } catch { /* 默认规则 */ } }
if (!file) { console.error('用法：node tools/number-bottomup.mjs <小说.txt> [-o out.json] [--examples ...]'); process.exit(1); }
const doc = numberText(fs.readFileSync(file, 'utf8'), { name: path.basename(file), examples });
if (outFile) { fs.mkdirSync(path.dirname(outFile), { recursive: true }); writeJsonAtomic(outFile, doc, 0); console.log('已写入', outFile); }
console.log('章 ' + doc.totals.chapters + ' · 段 ' + doc.totals.paragraphs + ' · 句 ' + doc.totals.sentences);
console.log('覆盖率 ' + (doc.coverage.ratio * 100).toFixed(2) + '%');
console.log('警告:', doc.warnings.length ? doc.warnings.join(' | ') : '无');