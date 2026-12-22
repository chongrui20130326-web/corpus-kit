import fs from 'node:fs';
import path from 'node:path';

const readJson = (file, fallback) => {
  try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback; } catch { return fallback; }
};

const mtime = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };

/**
 * 书籍工程一致性体检
 * - 硬约束：句子号范围、场景区间覆盖、跨表引用（SC / CH / M / D）
 * - 软约束：上下游文件的修改时间顺序（上游比下游新 → 下游可能过期）
 */
export function checkIntegrity(bookDir) {
  const l2 = path.join(bookDir, 'l2');
  const book = readJson(path.join(bookDir, 'book.json'), { chapters: [] });
  const scenesDoc = readJson(path.join(l2, 'scenes-llm.json'), { scenes: [] });
  const detailsDoc = readJson(path.join(l2, 'scene-details.json'), { details: {} });
  const mapDoc = readJson(path.join(l2, 'scene-map.json'), { scenes: {} });
  const charsDoc = readJson(path.join(l2, 'characters.json'), { characters: [] });
  const relsDoc = readJson(path.join(l2, 'relations.json'), { relations: [] });
  const mentionDoc = readJson(path.join(l2, 'mention-table.json'), { mentions: [] });
  const dialogDoc = readJson(path.join(l2, 'dialogue-table.json'), { dialog: [] });
  const cardsDoc = readJson(path.join(l2, 'character-cards.json'), { cards: {} });

  // 句子总数与句子号集合
  let maxSid = 0;
  const sids = new Set();
  for (const ch of book.chapters || []) for (const p of ch.paragraphs || []) for (const s of p.sentences || []) {
    const n = Number(String(s.sid || s.id || '').replace(/^.*S/, ''));
    if (n) { sids.add(n); if (n > maxSid) maxSid = n; }
  }

  const checks = [];
  const add = (key, label, status, detail, fix = '') => checks.push({ key, label, status, detail, fix });

  // 1) 场景区间
  const scenes = (scenesDoc.scenes || []).slice().sort((a, b) => Number(String(a.from).slice(1)) - Number(String(b.from).slice(1)));
  const sceneIds = new Set(scenes.map((s) => s.sceneId));
  let badRange = 0;
  let overlap = 0;
  const gaps = [];
  let cursor = 1;
  for (const sc of scenes) {
    const from = Number(String(sc.from).slice(1));
    const to = Number(String(sc.to).slice(1));
    if (!from || !to || from > to || to > maxSid) badRange += 1;
    if (from > cursor) gaps.push([cursor, from - 1]);
    if (from < cursor) overlap += 1;
    cursor = Math.max(cursor, to + 1);
  }
  if (cursor <= maxSid) gaps.push([cursor, maxSid]);

  add('sceneRange', '场景区间', badRange ? 'error' : (overlap || gaps.length ? 'warn' : 'ok'),
    `共 ${scenes.length} 场 · 越界 ${badRange} · 重叠 ${overlap} · 空洞 ${gaps.length}${gaps.length ? '（' + gaps.slice(0, 3).map(([a, b]) => 'S' + a + '~S' + b).join('、') + (gaps.length > 3 ? '…' : '') + '）' : ''}`,
    badRange || overlap || gaps.length ? '重新切分场景' : '');

  // 2) 场景引用（详述 / 人物卡 / 每场版本目录）
  const detailKeys = Object.keys(detailsDoc.details || {});
  const staleDetail = detailKeys.filter((k) => !sceneIds.has(k));
  let cardStale = 0;
  for (const c of Object.values(cardsDoc.cards || {})) {
    for (const sid of Object.keys(c.scenes || {})) if (!sceneIds.has(sid)) cardStale += 1;
  }
  const versionDir = path.join(l2, 'scene-details-versions');
  let versionStale = 0;
  if (fs.existsSync(versionDir)) {
    for (const name of fs.readdirSync(versionDir)) if (!sceneIds.has(name)) versionStale += 1;
  }
  add('sceneRefs', '场景号引用', (staleDetail.length || cardStale || versionStale) ? 'error' : 'ok',
    `详述 ${detailKeys.length} 场（失效 ${staleDetail.length}）· 人物卡失效 ${cardStale} 处 · 版本目录失效 ${versionStale} 个`,
    (staleDetail.length || cardStale || versionStale) ? '清理或重跑对应层' : '');

  // 3) 角色引用
  const chIds = new Set((charsDoc.characters || []).map((c) => c.id));
  let mapBad = 0;
  for (const list of Object.values(mapDoc.scenes || {})) for (const row of list) if (row.characterId && !chIds.has(row.characterId)) mapBad += 1;
  const dialogBad = (dialogDoc.dialog || []).filter((d) => d.characterId && !chIds.has(d.characterId)).length;
  const chNames = new Set((charsDoc.characters || []).map((c) => c.name));
  const chAlias = new Map();
  for (const c of charsDoc.characters || []) for (const a of c.aliases || []) if (!chAlias.has(a)) chAlias.set(a, c.name);
  const relOk = (v) => chNames.has(v) || chAlias.has(v) || chIds.has(v);
  const relBad = (relsDoc.relations || []).filter((r) => !relOk(r.a) || !relOk(r.b)).length;
  add('charRefs', '角色号引用', (mapBad || dialogBad || relBad) ? 'error' : 'ok',
    `人称映射失效 ${mapBad} 条 · 台词失效 ${dialogBad} 条 · 关系失效 ${relBad} 条`,
    (mapBad || dialogBad || relBad) ? '重跑人称关联 / 台词映射' : '');

  // 4) 句子号引用
  const badSentence = (arr, pick) => arr.filter((x) => { const n = Number(String(pick(x)).replace(/^.*S/, '')); return !n || n > maxSid; }).length;
  const mentionBad = badSentence(mentionDoc.mentions || [], (m) => m.sentence);
  const dialogSentenceBad = badSentence(dialogDoc.dialog || [], (d) => d.sentence);
  let mapSentenceBad = 0;
  for (const list of Object.values(mapDoc.scenes || {})) mapSentenceBad += badSentence(list, (r) => r.sentence);
  add('sentenceRefs', '句子号引用', (mentionBad || dialogSentenceBad || mapSentenceBad) ? 'error' : 'ok',
    `人称表越界 ${mentionBad} · 台词越界 ${dialogSentenceBad} · 映射越界 ${mapSentenceBad}（全书 ${maxSid} 句）`,
    (mentionBad || dialogSentenceBad || mapSentenceBad) ? '重新编号 / 重跑映射' : '');

  // 5) 编号唯一性
  const dup = (arr, key) => { const seen = new Set(); let n = 0; for (const x of arr) { const v = x[key]; if (seen.has(v)) n += 1; else seen.add(v); } return n; };
  const dupM = dup(mentionDoc.mentions || [], 'id');
  const dupD = dup(dialogDoc.dialog || [], 'id');
  add('unique', '编号唯一性', (dupM || dupD) ? 'error' : 'ok', `人称重复 ${dupM} · 台词重复 ${dupD}`, (dupM || dupD) ? '重新编号' : '');

  // 6) 上下游修改时间顺序
  const f = (name) => path.join(l2, name);
  const stalePairs = [
    ['book.json', 'scenes-llm.json', path.join(bookDir, 'book.json'), f('scenes-llm.json'), '原文比场景切分新'],
    ['scenes-llm.json', 'scene-details.json', f('scenes-llm.json'), f('scene-details.json'), '场景比场景详述新'],
    ['scenes-llm.json', 'scene-details-versions', f('scenes-llm.json'), f('scene-details-versions'), '场景比详述版本目录新'],
    ['scenes-llm.json', 'character-cards.json', f('scenes-llm.json'), f('character-cards.json'), '场景比人物卡新'],
    ['characters.json', 'scene-map.json', f('characters.json'), f('scene-map.json'), '真名表比人称映射新'],
    ['characters.json', 'dialogue-table.json', f('characters.json'), f('dialogue-table.json'), '真名表比台词表新'],
    ['characters.json', 'relations.json', f('characters.json'), f('relations.json'), '真名表比关系表新'],
    ['mention-table.json', 'scene-map.json', f('mention-table.json'), f('scene-map.json'), '人称表比人称映射新'],
  ];
  const stale = stalePairs.filter(([, , up, down, why]) => mtime(up) > mtime(down) + 1000).map(([u, d, , , why]) => `${why}（${u} → ${d}）`);
  add('freshness', '上下游新鲜度', stale.length ? 'warn' : 'ok',
    stale.length ? stale.slice(0, 4).join('；') + (stale.length > 4 ? `…共 ${stale.length} 处` : '') : '上下游修改时间顺序正常',
    stale.length ? '重跑偏旧的下游层' : '');

  const rank = { error: 2, warn: 1, ok: 0 };
  const worst = checks.reduce((m, c) => Math.max(m, rank[c.status]), 0);
  return {
    bookId: path.basename(bookDir),
    ok: worst === 0,
    worst: ['ok', 'warn', 'error'][worst],
    sentences: maxSid,
    scenes: scenes.length,
    checks,
  };
}
