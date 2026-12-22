# corpus-kit 数据层改造方案（交给其他模型执行）

> 目标读者：接手实现的工程师/模型。本文档自包含，不需要读历史对话。
> 项目根目录：`J:\小说初筛\corpus-kit`，运行时端口 4173，模型网关 `http://127.0.0.1:8090`。

---

## 0. 一句话目标

把「每次刷新页面才能看到新数据」和「JSON 整份覆盖导致数据丢失」两个问题解决掉：
**前端轮询 + SQLite 存储（先做 3 张大表）+ 原子写入**，分三个阶段，每阶段可独立上线、可回滚。

---

## 1. 现状

### 1.1 技术栈

```
Node.js 24，ESM（.mjs），零第三方依赖
HTTP 服务：app.mjs（原生 http，端口 4173）
前端：ui/index.html + ui/app.js + ui/style.css（无框架）
模型：LocalAI 网关 8090，OpenAI 兼容 /v1/chat/completions
```

### 1.2 数据文件（每本书一个目录 `work/<书名>/`）

| 文件 | 内容 | 规模（实测） |
|---|---|---|
| `book.json` | 章 → 段 → 句，句子带 `sid`（S1…S15532） | 15,532 句 |
| `l2/scenes-llm.json` | 场景 = 句子号区间 | 310 场 |
| `l2/characters.json` | 角色真名表 | 22 个 |
| `l2/relations.json` | 角色关系 | 14–1,810 条 |
| `l2/mention-table.json` | 人称编号（逐次出现） | 31,950 条 |
| `l2/scene-map.json` | 场景 → 人称 → 角色 | 29,882 条 |
| `l2/scene-details.json` | 场景详述 + 疑问 | 每场一条 |
| `l2/truncation-report.json` | 模型截断失败记录 | 少量 |
| `l2/*.progress.json` / `*.partial.jsonl` | 断点续跑进度 | 小文件 |

### 1.3 关键接口（app.mjs）

```
GET  /api/books
GET  /api/book/numbered?id=
GET  /api/scenes/llm?id=                 场景 + 每场逐句 lines
POST /api/scenes/segment                后台切分（spawn）
GET  /api/scenes/progress?id=           切分进度
GET  /api/scenes/detail/list?id=        场景详述列表 + 状态
GET  /api/scenes/detail?id=&sceneId=    单场详述
POST /api/scenes/detail                 生成单场详述（同步，慢，需废弃）
POST /api/scenes/detail/range           后台批量生成（spawn）
GET  /api/scenes/detail/progress?id=    详述进度
GET  /api/characters?id=                角色 + 人称 + 映射（全量返回）
POST /api/characters/table              重建角色表
POST /api/mentions/table                重建人称表
POST /api/characters/map                重跑场景映射
POST /api/characters/bind               手工绑定人称→角色
```

### 1.4 现存痛点

1. **界面不实时**：页面只在切标签时拉一次数据；除少数面板外没有轮询。
2. **覆盖事故**：工具结束时整份重写 JSON，测试/中断会覆盖已有结果（已发生两次，关系表从 1,810 条被覆盖成 14 条）。
3. **查询低效**：`GET /api/characters` 每次读 31,950 条人称 + 29,882 条映射，全表扫后过滤，响应约 1–3 秒。
4. **并发冲突**：多个工具同时写同一 JSON 没有锁。

---

## 2. 阶段划分

| 阶段 | 内容 | 预计工作量 | 风险 | 可独立上线 |
|---|---|---|---|---|
| 一 | 前端轮询 + 任务状态统一 | 1–2 小时 | 低 | 是 |
| 二 | SQLite（3 张大表）+ 原子写入 | 3–5 小时 | 中 | 是 |
| 三 | 全量入库（角色/关系/场景/疑问） | 1–2 天 | 高 | 是 |

**建议顺序：一 → 二 → 观察一周 → 三。**

---

## 3. 阶段一：前端轮询（不引入数据库）

### 3.1 需求

所有含后台任务或长列表的页面，进入后自动刷新，不需要用户按 F5；刷新页面不影响后台任务。

### 3.2 实现规范

```
统一封装 ui/app.js 里的 polling 工具：

const pollers = new Map();
function startPoll(key, fn, ms = 4000) {
  if (pollers.has(key)) return;
  const timer = setInterval(fn, ms);
  pollers.set(key, timer);
  fn();
}
function stopPoll(key) {
  const t = pollers.get(key);
  if (t) { clearInterval(t); pollers.delete(key); }
}
```

规则：

1. `switchView(view)` 进入某页时 `startPoll('scenes', loadScenesView)`，离开时 `stopPoll('scenes')`。
2. 轮询函数内部必须先 `await fetch` 再判断「数据指纹」：若 `JSON.stringify(新数据) === 上次` 则跳过 DOM 更新，避免闪烁。
3. 任务结束后自动停轮询：若 `progress.running === false` 且 `percent === 100`，`stopPoll`。
4. `document.visibilityState === 'hidden'` 时暂停，恢复可见时立即刷新一次。
5. 轮询间隔：进度类 4 秒，列表类 10 秒。

### 3.3 需要加轮询的页面

| 页面 | 轮询内容 | 间隔 |
|---|---|---|
| 场景切分 | `/api/scenes/progress` + `/api/scenes/llm` | 4s / 10s |
| 场景详述 | `/api/scenes/detail/progress` + `/api/scenes/detail/list` | 4s / 8s |
| 生成角色 | `/api/characters`（只取 totals） | 8s |
| 工作流水线 | `/api/pipeline` | 4s |

### 3.4 验收

- 后台跑详述时，不刷新页面，进度条和「场景 12/310」自动变化。
- 刷新页面后，进度立刻恢复到当前值，后台任务继续跑（可用 `Get-CimInstance Win32_Process` 确认 `gen-scene-details.mjs` 仍在）。

---

## 4. 阶段二：SQLite 存 3 张大表

### 4.1 选型

```
使用 Node 24 内置 node:sqlite（DatabaseSync），零依赖
数据库文件：work/<书名>/corpus.db
JSON 保留为导入/导出格式，不删除
```

### 4.2 表结构（DDL）

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;

-- 书
CREATE TABLE IF NOT EXISTS book (
  id          TEXT PRIMARY KEY,        -- 书名（即 work/<书名> 的目录名）
  title       TEXT NOT NULL,
  sentence_total INTEGER NOT NULL DEFAULT 0,
  imported_at TEXT NOT NULL
);

-- 场景（来自 scenes-llm.json）
CREATE TABLE IF NOT EXISTS scene (
  book_id     TEXT NOT NULL,
  scene_id    TEXT NOT NULL,           -- SC001
  chapter_id  TEXT NOT NULL,
  title       TEXT,
  s_from      INTEGER NOT NULL,        -- 句子号
  s_to        INTEGER NOT NULL,
  sentences   INTEGER NOT NULL,
  source      TEXT,                    -- model | rules
  PRIMARY KEY (book_id, scene_id)
);
CREATE INDEX IF NOT EXISTS idx_scene_range ON scene(book_id, s_from, s_to);

-- 人称（来自 mention-table.json）
CREATE TABLE IF NOT EXISTS mention (
  book_id     TEXT NOT NULL,
  mention_id  TEXT NOT NULL,           -- M000001
  surface     TEXT NOT NULL,
  cls         TEXT,                    -- pronoun | name | kinship | role | collective
  sentence    INTEGER NOT NULL,
  start_off   INTEGER,
  end_off     INTEGER,
  in_dialog   INTEGER NOT NULL DEFAULT 0,
  scene_id    TEXT,                    -- 由句子号落入场景计算（可空）
  character_id TEXT,                   -- 来自 scene-map 的映射结果（可空）
  PRIMARY KEY (book_id, mention_id)
);
CREATE INDEX IF NOT EXISTS idx_mention_scene ON mention(book_id, scene_id);
CREATE INDEX IF NOT EXISTS idx_mention_sentence ON mention(book_id, sentence);

-- 场景详述（来自 scene-details.json，整条存 JSON 字符串便于结构演进）
CREATE TABLE IF NOT EXISTS scene_detail (
  book_id     TEXT NOT NULL,
  scene_id    TEXT NOT NULL,
  detail_id   TEXT,                    -- SD001
  payload     TEXT NOT NULL,           -- 详述 JSON 原文
  questions   INTEGER NOT NULL DEFAULT 0,
  pronoun_hits INTEGER NOT NULL DEFAULT 0,
  generated_at TEXT NOT NULL,
  PRIMARY KEY (book_id, scene_id)
);
```

> `scene_detail.payload` 存整条 JSON：详述结构还在演进（人物字段、疑问类型会变），拆列会频繁迁移；查询按场景取整条即可。

### 4.3 迁移脚本 `tools/migrate-to-sqlite.mjs`

要求：

1. 幂等：重复执行不产生重复数据（`INSERT OR REPLACE`）。
2. 顺序：book → scene → mention → scene_detail。
3. `mention.scene_id` 由 `sentence` 落入 `scene` 区间计算；落不到任何场景的留 NULL（当前 0 条，但代码要兼容）。
4. `mention.character_id` 取 `scene-map.json` 里的映射；同时过滤掉不在 `characters.json` 里的旧编号（历史脏数据 CH23–CH27）。
5. 迁移完成后打印统计：场景数、人称数、已映射数、详述数，并与 JSON 里的 totals 对比，不一致就报错退出（非 0）。
6. 迁移前把源 JSON 复制到 `l2/backup-<时间戳>/`。

### 4.4 接口改造（保持响应结构不变）

| 接口 | 改造 |
|---|---|
| `GET /api/scenes/llm?id=` | 场景从 `scene` 表读；`lines` 仍从 `book.json` 读（句子正文没入库） |
| `GET /api/scenes/detail/list?id=` | 列表从 `scene` LEFT JOIN `scene_detail` 生成，一次 SQL 出全部状态 |
| `GET /api/scenes/detail?id=&sceneId=` | 从 `scene_detail.payload` 反序列化 |
| `GET /api/characters?id=` | 人称从 `mention` 表按 `scene_id` 聚合；`characters` 仍读 `characters.json` |
| `GET /api/scenes/detail/progress?id=` | `SELECT COUNT(*) FROM scene_detail` + `SELECT SUM(sentences) FROM scene JOIN scene_detail` |

**响应 JSON 字段必须与现在完全一致**，前端不改也能跑（这是验收硬性条件）。

### 4.5 写入改造

| 工具 | 改为 |
|---|---|
| `tools/build-mention-table.mjs` | 生成后写入 `mention` 表（事务批量插入），同时仍导出 `mention-table.json` |
| `tools/rebucket-scene-map.mjs` | 更新 `mention.character_id`（按 scene 区间重算 `scene_id`） |
| `tools/gen-scene-details.mjs` | 每场生成后 `INSERT OR REPLACE` 进 `scene_detail`，同时写 `scene-details.json` |
| `tools/segment-scenes-llm.mjs` | 切分完成后写入 `scene` 表 |

写入统一封装 `core/db.mjs`：

```js
import { DatabaseSync } from 'node:sqlite';

export function openDb(bookDir) {
  const db = new DatabaseSync(path.join(bookDir, 'corpus.db'));
  db.exec('PRAGMA journal_mode = WAL');
  return db;
}

export function upsertMentions(db, bookId, rows) {
  const stmt = db.prepare(`INSERT OR REPLACE INTO mention
    (book_id, mention_id, surface, cls, sentence, start_off, end_off, in_dialog, scene_id, character_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  db.exec('BEGIN');
  try { for (const r of rows) stmt.run(...); db.exec('COMMIT'); }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}
```

### 4.6 原子写 JSON（保留 JSON 时也必须有）

所有「整份写 JSON」的地方改成：

```js
const tmp = file + '.tmp';
fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
fs.renameSync(tmp, file);   // 同盘 rename 是原子的
```

并加简单互斥锁文件 `*.lock`（存在则等待 200ms 重试，超过 30 秒报错）。

---

## 5. 阶段三：全量入库（可选，暂缓）

把 `characters.json`、`relations.json`、`scenes-llm.json`（已有 scene 表）、`scene_details.questions` 全部拆表：

```sql
CREATE TABLE character (book_id, char_id, name, aliases_json, first_scene, PRIMARY KEY(book_id, char_id));
CREATE TABLE relation (book_id, from_id, type, to_id, scenes_json, evidence_json, confidence, PRIMARY KEY(book_id, from_id, type, to_id));
CREATE TABLE question (book_id, q_id, detail_id, scene_id, type, description, preprocessed, analyzed, evidence_json, status);
```

`question.status`：`open | accepted | rejected`，用于把详述里的「疑问」变成待办清单。

**注意**：角色/关系的结构还在频繁调整（类型词表、疑问类型都改过几次），现在入库会导致反复迁移。**建议观察一周后再做。**

---

## 6. 验收标准（逐条可测）

**阶段一**

1. 后台跑详述，前台不刷新，`#sdStatus` 文本在 10 秒内变化至少一次。
2. 刷新页面后 3 秒内进度恢复显示，且后台进程仍在（`gen-scene-details.mjs` 出现在进程列表）。
3. 切到别的标签再切回来，轮询恢复且没有重复定时器（控制台无重复请求）。

**阶段二**

4. `node tools/migrate-to-sqlite.mjs "work/美少妇的哀羞"` 输出统计与 JSON 一致，二次执行结果不变。
5. `GET /api/characters?id=美少妇的哀羞` 响应 JSON 与改造前 `diff` 为空（字段、数量一致）。
6. `GET /api/characters` 响应时间 < 500ms（当前 1–3 秒）。
7. 生成一场详述后立即查询，数据已入库（不需要重启服务）。
8. 迁移中断（Ctrl+C）后重跑，不产生重复行、不丢数据。

**回归**

9. 场景切分、生成角色、场景详述三条主流程各跑一次，结果与改造前一致。

---

## 7. 回滚方案

```
阶段一：git 回滚 ui/app.js 即可，无数据影响
阶段二：删除 work/<书名>/corpus.db，接口 feature flag 切回读 JSON
        建议加环境变量 STORAGE=json|sqlite，默认 json，
        验证通过后再改默认值
```

`STORAGE` 开关必须在阶段二实现时就带上，否则回滚要改代码。

---

## 8. 风险清单

| 风险 | 影响 | 对策 |
|---|---|---|
| `node:sqlite` API 在 Node 24 仍是实验特性 | 未来版本可能变 | 封装在 `core/db.mjs` 一处，便于替换 |
| 迁移时 JSON 与 DB 双写不一致 | 数据分叉 | 以 DB 为准，JSON 只在迁移和导出时写 |
| 前端轮询导致请求过多 | 服务压力 | 只轮询轻量接口，列表类 8–10 秒 |
| 详述结构继续演进 | `payload` 字段解析失败 | 解析失败时回退到原始 JSON 文本展示 |

---

## 9. 任务拆分（给执行者的清单）

```
阶段一
[ ] 1. ui/app.js 增加 startPoll/stopPoll 工具
[ ] 2. switchView 里接入四个页面的轮询
[ ] 3. 实现数据指纹比较，避免闪烁
[ ] 4. visibilityState 处理
[ ] 5. 手工验证 3 条验收

阶段二
[ ] 6. 新建 core/db.mjs（openDb / schema / upsert 封装）
[ ] 7. tools/migrate-to-sqlite.mjs（幂等 + 统计校验 + 备份）
[ ] 8. app.mjs 四个接口改为查库（响应结构不变）
[ ] 9. 三个写入工具改为双写（DB + JSON）
[ ] 10. STORAGE 环境开关
[ ] 11. 全部 JSON 写入改原子替换 + 锁
[ ] 12. 跑通阶段二 5 条验收 + 回归 3 条

阶段三（观察一周后再开）
[ ] 13. character / relation / question 建表与迁移
[ ] 14. 疑问状态流转接口（open → accepted/rejected）
[ ] 15. 关系表按证据投票重建（≥2 场支持）
```

---

## 10. 附：现有数据规模（用于迁移校验）

```
book.json          15,532 句
scenes-llm.json    310 场，平均 50.1 句，最大 124 句
characters.json    22 个角色
mention-table.json 31,950 条（对白内 9,977 条）
scene-map.json     29,882 条，已映射 29,288 条
scene-details.json 12 场（含疑问字段）
relations.json     14 条（当前状态，需重建）
```
