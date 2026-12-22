import fs from 'node:fs';
import path from 'node:path';
import { getTemplate } from '../../core/prompt-templates.mjs';
import { resolvePrompt, resolveModel as resolveTabModel } from '../../core/tab-config.mjs';
/** 中文数字转阿拉伯数字（支持 一..九百九十九） */
function cnNumber(text) {
  const s = String(text || '').trim();
  if (/^\d+$/.test(s)) return Number(s);
  const digits = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const units = { 十: 10, 百: 100, 千: 1000 };
  let total = 0;
  let section = 0;
  let number = 0;
  for (const ch of s) {
    if (digits[ch] !== undefined) { number = digits[ch]; continue; }
    if (units[ch]) {
      const unit = units[ch];
      section += (number || 1) * unit;
      number = 0;
      continue;
    }
    return null;
  }
  total = section + number;
  return total > 0 ? total : null;
}

export function readCleanReference(root = process.env.CORPUS_ROOT || 'work') {
  const CLEAN_REF_FILE = path.join(root, '.config', 'clean-reference.json');
  try { return fs.existsSync(CLEAN_REF_FILE) ? (JSON.parse(fs.readFileSync(CLEAN_REF_FILE, 'utf8')).reference || '') : ''; } catch { return ''; }
}
export function saveCleanReference(reference, root = process.env.CORPUS_ROOT || 'work') {
  const CLEAN_REF_FILE = path.join(root, '.config', 'clean-reference.json');
  try {
    fs.mkdirSync(path.dirname(CLEAN_REF_FILE), { recursive: true });
    fs.writeFileSync(CLEAN_REF_FILE, JSON.stringify({ reference }, null, 1), 'utf8');
  } catch { /* 忽略 */ }
}

/** 清洗后重新梳理全书：书名 + 目录 + 正文三段式（同时统一括号式章标题）。 */

// 原文每章标题相同（例如都写「第3章」）时，按出现顺序重编号，保证目录不重复
export function renumberDuplicateHeadings(text) {
  const lines = String(text || '').split('\n');
  const idx = [];
  const numbers = [];
  lines.forEach((line, i) => {
    const m = line.match(/^《(.+?)》（第([0-9]+)章）\s*(.*)$/);
    if (m) {
      idx.push({ i, book: m[1], title: (m[3] || '').trim() });
      numbers.push(Number(m[2]));
    }
  });
  if (idx.length < 2) return { text, changed: 0 };
  const duplicated = new Set(numbers).size < numbers.length;
  const sameTitle = new Set(idx.map((x) => x.title)).size === 1 && idx.some((x) => x.title);
  if (!duplicated && !sameTitle) return { text, changed: 0 };

  idx.forEach((item, k) => {
    const num = k + 1;
    lines[item.i] = '《' + item.book + '》（第' + num + '章）' + (item.title ? ' ' + item.title : '');
  });
  return { text: lines.join('\n'), changed: idx.length };
}

function buildStructuredBook(body, fallbackName = '') {
  const lines = String(body || '').split('\n');
  const chapters = [];
  let book = '';

  const outLines = [];
  for (const line of lines) {
    // 已统一的格式：《书名》（第N章）标题
    const formatted = line.match(/^《(.+?)》（第([0-9]+)章）\s*(.*)$/);
    if (formatted) {
      if (!book) book = formatted[1].trim();
      chapters.push({ number: Number(formatted[2]), title: (formatted[3] || '').trim(), line });
      outLines.push(line);
      continue;
    }
    // 括号式章标题：标题（一）/（二）/（一百八十）
    const paren = line.trim().match(/^(.{1,20}?)[（(]([一二三四五六七八九十百千零两\d]{1,8})[）)]$/);
    if (paren) {
      const number = cnNumber(paren[2]);
      if (number) {
        if (!book) book = paren[1].trim();
        const unified = `《${book}》（第${number}章）`;
        chapters.push({ number, title: '', line: unified, from: line });
        outLines.push(unified);
        continue;
      }
    }
    outLines.push(line);
  }

  const bookName = book || fallbackName || '未命名';
  const toc = chapters.map((item) => `第${item.number}章 ${item.title || '（无标题）'}`).join('\n');
  const structured = [
    `书名《${bookName}》`,
    '',
    `共 ${chapters.length} 章`,
    '',
    '清洗后目录：',
    toc || '（没有识别到章节）',
    '',
    '清洗正文：',
    '',
    outLines.join('\n'),
  ].join('\n');

  return { structured, bookName, chapterCount: chapters.length, chapters };
}

/** 收集疑似章标题的候选行（短行、无句末标点）。 */
function chapterCandidates(text, limit = 500) {
  const lines = String(text || '').split('\n');
  const NUMBERED = /^(第[一二三四五六七八九十百千零两\d]{1,8}[章节回]|.{0,26}[（(](?:续|之|外|番外|第)?\s*[一二三四五六七八九十百千零两\d]{1,8}[）)](\s*(?:[（(]\s*续\s*[一二三四五六七八九十百千零两\d]{1,8}\s*[）)]|续\s*[（(]\s*[一二三四五六七八九十百千零两\d]{1,8}\s*[）)]))?)/;
  const numbered = [];
  const others = [];
  const seen = new Set();
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.length > 40 || seen.has(t)) continue;
    if (/[。！？!?；;]$/.test(t)) continue;
    seen.add(t);
    if (NUMBERED.test(t)) numbered.push(t);
    else if (others.length < 80) others.push(t);
  }
  return [...numbered, ...others].slice(0, limit);
}


/** 从一行标题里解析章号：第N章 / 第N节 / 第N回 / 标题（一） */
function isXuSeries(line) {
  return /[（(]\s*续\s*[一二三四五六七八九十百千零两\d]{1,8}/.test(String(line || ""));
}

function xuSuffix(line) {
  const s = String(line || '').trim();
  const m = s.match(/[（(]\s*续\s*([一二三四五六七八九十百千零两\d]{1,8})\s*[）)]\s*$/) || s.match(/续\s*[（(]\s*([一二三四五六七八九十百千零两\d]{1,8})\s*[）)]\s*$/);
  if (!m) return null;
  const n = cnNumber(m[1]);
  return n ? { n, text: '续' + n } : null;
}

function numberFromLine(line) {
  let text = String(line || '').trim();
  const suffix = xuSuffix(text);
  if (suffix) {
    text = text.replace(/[（(]\s*续\s*[一二三四五六七八九十百千零两\d]{1,8}\s*[）)]\s*$/, '').trim();
    text = text.replace(/续\s*[（(]\s*[一二三四五六七八九十百千零两\d]{1,8}\s*[）)]\s*$/, '').trim();
  }
  const zhang = text.match(/^第([一二三四五六七八九十百千零两\d]{1,8})[章节回]/);
  if (zhang) { const n = cnNumber(zhang[1]); if (n) return n; }
  // 形如「《书名》（第3章）」，章号在括号里且带「章」字
  const inParen = text.match(/[（(]\s*第?\s*([一二三四五六七八九十百千零两\d]{1,8})\s*[章节回]\s*[）)]/);
  if (inParen) {
    const n = cnNumber(inParen[1]);
    if (n) return n;
  }
  const paren = text.match(/[（(](续|之|外|番外|第)?\s*([一二三四五六七八九十百千零两\d]{1,8})(?:[）)]|[、,，.：:\s][^）)]*[）)])\s*$/);
  if (paren) { const n = cnNumber(paren[2]); if (n) return paren[1] === '续' ? 1000 + n : n; }
  return null;
}

/** 让模型判断哪些行是章节标题：分块送短行，返回 { line, number }。不再用正则预筛。 */
async function pickChapterRows(text, model, chat) {
  const lines = String(text || '').split('\n');
  const rows = [];
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i].trim();
    if (!raw || raw.length > 40) continue;
    if (/[。！？!?；;]$/.test(raw)) continue;
    rows.push({ index: i, line: raw });
  }
  if (!rows.length) return { rows: [] };

  const CHUNK = 60;
  const picked = [];
  let lastNumber = 0;

  for (let start = 0; start < rows.length; start += CHUNK) {
    const part = rows.slice(start, start + CHUNK);
    const prompt = [
      getTemplate('clean'),
      '下面是小说正文里的短行，每行前面是行号。',
      '请判断哪些行是「章节标题」，并按顺序给出章号。',
      '注意：',
      '· 章节标题通常是「第N章 xxx」「第N回 ...」「标题（一）」「Chapter N」等，也可能是没有编号的独立短标题',
      '· 正文句子、对话、人名、地址、时间不要选',
      '· 章号取标题里写明的数字；标题没写数字就用上一个章号 + 1',
      '· 同一本书的章节标题格式通常一致：找到一种格式后，把全文里同格式的行全部选出',
      '· 宁可多选也不要漏选：漏掉一章比多选一行更糟',
      '· 每条都要给出章号；章号按标题里的数字，没写数字就按出现顺序递增',
      '· 章节标题可能有多种写法：可能是《书名》（第xx章），也可能是「第69章」「69.」「【第N章】」等；不要只看一种格式',
      '',
      (readCleanReference() ? ('【用户提供的章节标题参考】\n' + readCleanReference() + '\n请严格按这个格式，把全文里同格式的行都找出来。') : ''),
      '【上一块最后章号】' + lastNumber,
      '',
      '【短行】',
      part.map((r) => r.index + ' | ' + r.line).join('\n'),
      '',
      '只返回 JSON：{"rows":[{"行号":12,"章号":1}]}',
      resolvePrompt('clean') ? ('【补充要求】' + resolvePrompt('clean')) : '',
    ].join('\n');

    try {
      if (!chat) continue;
      const result = await chat({ prompt, model: model || resolveTabModel('clean', 'qwen3.5:9b-uncensored-q8_0_64K', process.env.CLEAN_MODEL), maxTokens: 2000, temperature: 0.1, source: 'clean-chapters' });
      const raw = String(result.content || '');
      const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
      const parsed = JSON.parse(json);
      for (const item of Array.isArray(parsed.rows) ? parsed.rows : []) {
        const idx = Number(item['行号'] ?? item.index);
        const n = Number(item['章号'] ?? item.number);
        const row = rows.find((r) => r.index === idx);
        if (!row) continue;
        const number = Number.isFinite(n) && n > 0 ? n : lastNumber + 1;
        if (picked.some((x) => x.line === row.line)) continue;
        picked.push({ line: row.line, number });
        lastNumber = Math.max(lastNumber, number);
      }
    } catch { /* 跳过该块 */ }
  }

  const ref = readCleanReference();
  const tpl = titleTemplate(ref);
  // templateFallback：模型漏掉的同格式标题用参考格式补齐
  if (tpl) {
    for (const row of rows) {
      if (picked.some((x) => x.line === row.line)) continue;
      if (!tpl.test(row.line)) continue;
      const m = row.line.match(tpl);
      const n = m ? cnNumber(m[1]) : null;
      picked.push({ line: row.line, number: n || lastNumber + 1 });
      if (n) lastNumber = Math.max(lastNumber, n);
    }
    picked.sort((a, b) => rows.findIndex((r) => r.line === a.line) - rows.findIndex((r) => r.line === b.line));
  }

  return { rows: picked };
}

/** 从参考标题推导格式：把数字段替换成捕获组，用于补充模型漏掉的标题 */
function titleTemplate(reference) {
  const first = String(reference || '').split('\n').map((s) => s.trim()).filter(Boolean)[0];
  if (!first) return null;
  let escaped = first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  escaped = escaped.replace(/《[^》]*》/g, '《.*》');
  escaped = escaped.replace(/[0-9０-９]+/g, '([0-9０-９]+)');
  escaped = escaped.replace(/[一二三四五六七八九十百千零两]+/g, '([一二三四五六七八九十百千零两]+)');
  try { return new RegExp('^' + escaped + '$'); } catch { return null; }
}

function normTitle(value) {
  return String(value || '')
    .replace(/[《》「」『』（）()\s:：·、,，.。!！?？]/g, '')
    .trim();
}

function unifiedTocTitle(raw, bookName) {
  let text = String(raw || "").trim();
  // 括号里的序号统一成阿拉伯数字：（九十三）→（93）、（续16）保留
  text = text.replace(/[（(](?:续|之|外|番外)?\s*([一二三四五六七八九十百千零两\d]{1,8})([、,，.：:\s][^）)]*)?[）)]/g, (whole, digits, tail) => {
    const n = cnNumber(digits);
    if (!n) return whole;
    const keepXu = /[（(]\s*(续|之|外|番外)/.test(whole);
    return "（" + (keepXu ? "续" : "") + n + (tail || "") + "）";
  });
  text = text.replace(/^第[一二三四五六七八九十百千零两\d]{1,8}[章节回][:：\s]*/, "");
  return text.replace(/\s+/g, " ").trim();
}

export async function buildStructuredBookAsync(body, fallbackName, model, chat) {
  const text = String(body || '');
  const lines = text.split('\n');
  const bookName = String(fallbackName || '').trim() || '未命名';

  const { rows: picked } = await pickChapterRows(text, model, chat);

  // 参考格式补全：把与参考标题同格式的行补进章节列表
  {
    const ref = readCleanReference();
    const tpl = titleTemplate(ref);
    if (tpl) {
      let lastNo = picked.reduce((m, x) => Math.max(m, Number(x.number) || 0), 0);
      for (const line of lines) {
        const s = line.trim();
        if (!s || s.length > 60) continue;
        if (picked.some((x) => x.line === s)) continue;
        if (!tpl.test(s)) continue;
        const m = s.match(tpl);
        const n = m ? cnNumber(m[1]) : null;
        picked.push({ line: s, number: n || lastNo + 1 });
        if (n) lastNo = Math.max(lastNo, n);
      }
    }
  }

  const chapters = [];
  let lastNumber = 0;
  for (const item of picked) {
    const line = item.line;
    const number = item.number;
    if (chapters.some((c) => c.number === number)) continue;   // 重复章号只留第一条
    chapters.push({ number, title: line, raw: line });
    lastNumber = Math.max(lastNumber, number);
  }

  const warnings = [];
  const numbers = chapters.map((c) => c.number).filter((n) => n < 1000).sort((a, b) => a - b);
  for (let i = 1; i < numbers.length; i += 1) {
    if (numbers[i] !== numbers[i - 1] + 1) warnings.push('缺第' + (numbers[i - 1] + 1) + '章（第' + numbers[i - 1] + '章 → 第' + numbers[i] + '章）');
  }
  if (numbers.length && numbers[0] !== 1) warnings.push('开头不是第1章（从第' + numbers[0] + '章开始）');
  const dupCount = picked.length - chapters.length;
  if (dupCount > 0) warnings.push('有 ' + dupCount + ' 行章号重复，已跳过');

  // 补录裸章号行：形如「第69章」这种没有书名的标题，也要纳入章节并统一格式
  {
    for (const line of lines) {
      const s = line.trim();
      if (!s || s.length > 20) continue;
      if (chapters.some((c) => c.raw === s)) continue;
      const m = s.match(/^第([0-9一二三四五六七八九十百千零两]{1,8})[章回](\s+.+)?$/);
      if (!m) continue;
      const n = cnNumber(m[1]);
      if (!n) continue;
      if (chapters.some((c) => c.number === n)) continue;
      chapters.push({ number: n, title: (m[2] || '').trim(), raw: s });
    }
  }

  // 统一标题：书名 + 章号 + 原标题（去掉书名与编号残留）
  const rawSet = new Map(chapters.map((c) => [c.raw, c]));
  const outLines = lines.map((line) => {
    const hit = rawSet.get(line.trim());
    if (hit && /[。！？!?]/.test(hit.raw)) return line;   // 标题行混了正文，保持原样
    if (!hit) return line;
    let title = '';
    const inner = hit.raw.match(/[（(][一二三四五六七八九十百千零两\d]{1,8}[、,，.：:\s]+([^）)]{1,40})[）)]\s*$/);
    if (inner) title = inner[1].trim();
    else {
      const zhangTitle = hit.raw.match(/^第[一二三四五六七八九十百千零两\d]{1,8}[章节回][:：\s]+(.+)$/);
      if (zhangTitle) title = zhangTitle[1].trim();
    }
    if (normTitle(title) === normTitle(bookName) || !normTitle(title)) title = '';
    const suffix = xuSuffix(hit.raw);
    const label = hit.number >= 1000 ? ('续' + (hit.number - 1000)) : ('第' + hit.number + '章' + (suffix ? ' ' + suffix.text : ''));
    const heading = `《${bookName}》（${label}）${title ? ' ' + title : ''}`;
    hit.heading = heading;
    return heading;
  });

  // 原文标题重复（如每章都写「第3章」）时，按出现顺序重编号，避免目录一串相同标题
  {
    const numbers = chapters.map((c) => Number(c.number));
    const duplicated = new Set(numbers).size < numbers.length;
    const titles = chapters.map((c) => normTitle(c.titleText || ''));
    const sameTitle = titles.length > 1 && new Set(titles).size === 1;
    if (duplicated || sameTitle) {
      chapters.forEach((c, i) => {
        c.number = i + 1;
        const label = '第' + c.number + '章';
        const keepTitle = c.titleText && normTitle(c.titleText) !== normTitle(bookName) && normTitle(c.titleText) !== '第' + (i + 1) + '章';
        c.heading = '《' + bookName + '》（' + label + '）' + (keepTitle ? ' ' + c.titleText : '');
      });
      console.log('标题重复，已按顺序重编号：' + chapters.length + ' 章');
    }
  }

  // 自检：正文里像章节标题却没被纳入的行
  {
    const chapterRaws = new Set(chapters.map((c) => c.raw));
    const leftovers = lines
      .map((l) => l.trim())
      .filter((s) => s && s.length <= 30 && /^(第[0-9一二三四五六七八九十百千零两]{1,8}[章回]|[《【].{0,20}第[0-9一二三四五六七八九十百千零两]{1,8}[章回][》】].*)$/.test(s))
      .filter((s) => !chapterRaws.has(s));
    if (leftovers.length) warnings.push('有 ' + leftovers.length + ' 行像章节标题但未纳入章节：' + leftovers.slice(0, 5).join(' / '));
  }

  const sorted = chapters.slice().sort((a, b) => (a.number >= 1000 ? 1e9 + a.number : a.number) - (b.number >= 1000 ? 1e9 + b.number : b.number));
  const tocLines = [];
  let prev = (sorted[0]?.number || 1) - 1;
  let xuStarted = false;
  for (const c of sorted) {
    if (c.number >= 1000) {
      if (!xuStarted) { tocLines.push(''); tocLines.push('续篇：'); xuStarted = true; }
      tocLines.push(c.heading || ('续' + (c.number - 1000)));
      continue;
    }
    if (prev < 1000) for (let n = prev + 1; n < c.number; n += 1) tocLines.push('（缺第' + n + '章）');
    tocLines.push(c.heading || ('第' + c.number + '章'));
    prev = c.number;
  }
  const toc = tocLines.join('\n');

  const structured = [
    `书名《${bookName}》`,
    '',
    `共 ${chapters.length} 章`,
    '',
    '清洗后目录：',
    toc || '（没有识别到章节）',
    '',
    '清洗正文：',
    '',
    outLines.join('\n'),
  ].join('\n');

  const tocList = chapters.slice().sort((a, b) => a.number - b.number).map((c) => c.heading || ('第' + c.number + '章'));
  const cleanDoc = { 书名: bookName, 目录: tocList, 正文: outLines.join('\n') };
  return { structured, bookName, chapterCount: chapters.length, chapters, warnings: [...new Set(warnings)], cleanDoc };
}

