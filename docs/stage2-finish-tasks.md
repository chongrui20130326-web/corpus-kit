# 阶段二收尾任务说明（交给实现方）

> 背景：阶段一（前端轮询）已验证通过。阶段二目前只完成了「数据库建立 + 迁移脚本」，
> 服务端接口和写入工具仍在使用 JSON，因此阶段二**尚未完成**，不能进入阶段三。
> 项目根目录：`J:\小说初筛\corpus-kit`，Node 24，ESM，零第三方依赖。

---

## 一、现状核对（已由验收方确认）

### 已完成

```
core/db.mjs                        存在
tools/migrate-to-sqlite.mjs        存在，幂等
work/美少妇的哀羞/corpus.db         5.9 MB
迁移校验（实际执行结果）
  场景    SQLite 310   / JSON 310    ✓
  人称    SQLite 31950 / JSON 31950  ✓
  已映射  SQLite 29288 / JSON 29288  ✓
  详述    SQLite 14    / JSON 14     ✓
迁移前自动备份到 l2/backup-2026-11-01T09-25-08/
```

### 未完成（本次任务范围）

```
① app.mjs 没有 openDb 调用，没有 STORAGE 开关
   实测 /api/characters 188ms，读的仍是 JSON 文件

② 三个写入工具没有双写
   tools/gen-scene-details.mjs     只写 JSON
   tools/rebucket-scene-map.mjs    只写 JSON
   tools/build-mention-table.mjs   只写 JSON
   → 生成详述后数据库仍停留在 14 条

③ JSON 写入仍是整份 writeFileSync，没有原子替换，也没有锁
```

---

## 二、本次要交付的内容（按顺序，逐项确认）

### 任务 1：STORAGE 开关 + 接口读库

在 `app.mjs` 顶部读取：

```js
const STORAGE = String(process.env.STORAGE || 'json').toLowerCase(); // json | sqlite
```

**默认必须是 `json`**，不得改变现有行为。

当 `STORAGE === 'sqlite'` 时，以下四个接口改为读库（其余接口不动）：

| 接口 | 读库方式 |
|---|---|
| `GET /api/scenes/llm?id=` | 场景从 `scene` 表取；`lines` 仍从 `book.json` 读（句子正文没入库） |
| `GET /api/scenes/detail/list?id=` | `scene` LEFT JOIN `scene_detail`，一次 SQL 出全部状态（含 detailId、人物数、情节数） |
| `GET /api/scenes/detail?id=&sceneId=` | 从 `scene_detail.payload` 反序列化 |
| `GET /api/characters?id=` | `mentions` 从 `mention` 表按 `scene_id` 聚合；角色表仍读 `characters.json` |

**硬性要求：响应 JSON 的字段名、嵌套结构、字段类型必须与 `STORAGE=json` 时完全一致。**
前端不改代码就能在两种模式间切换。

### 任务 2：三个写入工具双写

| 工具 | 要求 |
|---|---|
| `tools/gen-scene-details.mjs` | 每场生成后：写 JSON（原子）+ `INSERT OR REPLACE` 进 `scene_detail` |
| `tools/rebucket-scene-map.mjs` | 重新分桶后：写 JSON（原子）+ 批量更新 `mention.character_id` 和 `mention.scene_id` |
| `tools/build-mention-table.mjs` | 生成后：写 JSON（原子）+ 事务批量插入 `mention` |

双写失败时：**抛错并保留 JSON 已写的那份**，不要静默吞掉，也不要留下半条数据（用事务）。

### 任务 3：原子写 + 锁

所有整份写 JSON 的地方改成：

```js
const tmp = file + '.tmp';
fs.writeFileSync(tmp, JSON.stringify(data, null, 1), 'utf8');
fs.renameSync(tmp, file);
```

并加同目录锁文件 `<file>.lock`：

```
创建锁：fs.openSync(lock, 'wx') 成功才继续；失败则每 200ms 重试
超过 30 秒抛错「写入被占用：<file>」
写完 finally 里 fs.rmSync(lock)
```

---

## 三、交付格式

每完成一个任务，交付：

```
1. 完整文件内容（整份覆盖，不要 diff 片段）
2. 验收命令（PowerShell，可直接复制执行）
3. 一句话说明改了什么
```

一次只交付一个任务，等验收方确认后再做下一个。

---

## 四、验收标准（验收方会按下表逐条测）

**任务 1**

```
① 默认启动（不设 STORAGE）：/api/characters 返回与改造前一致，耗时约 150–200ms
② STORAGE=sqlite 启动：同一接口返回的 JSON 与 ① 逐字段 diff 为空
③ STORAGE=sqlite 下 /api/characters 耗时 < 500ms
④ STORAGE=sqlite 下 /api/scenes/detail/list 返回的 310 条里，done 状态与 database 一致
```

**任务 2**

```
⑤ 生成一场详述（node tools/gen-scene-details.mjs "work/美少妇的哀羞" 1）
   执行后立即 SELECT COUNT(*) FROM scene_detail → 数量 +1，无需重启服务
⑥ 重建人称表后 SELECT COUNT(*) FROM mention → 与 JSON 条数一致（31950）
⑦ 重跑 rebucket 后 SELECT COUNT(*) FROM mention WHERE character_id <> '' → 与 JSON 已映射数一致（29288）
```

**任务 3**

```
⑧ 并发写测试：同时启动两个 gen-scene-details（不同场景范围），
   两个都成功或其中一个明确报「写入被占用」，不能出现文件损坏
⑨ 写入过程中强杀进程，JSON 文件仍可被 JSON.parse 正常读取（说明用了临时文件替换）
```

**回滚**

```
⑩ 删除 corpus.db，STORAGE=json 启动，全部功能正常
```

---

## 五、禁止事项

```
· 不要修改 work/ 下除 corpus.db 与 backup-* 之外的任何数据
· 不要删除 l2/*.json（JSON 仍是唯一可信来源，DB 是加速副本）
· 不要改前端 ui/ 目录下任何文件（阶段一已验收）
· 不要改 docs/ 下的文档
· 不要引入 npm 依赖（node:sqlite 是内置模块）
· 不要把 STORAGE 默认值改成 sqlite（验收通过后再由使用方决定）
```

---

## 六、完成后请说明

```
1. 四项接口在 STORAGE=sqlite 下的响应时间（各测 3 次取中位数）
2. 双写失败时的行为（贴一段错误日志样例）
3. 你认为阶段三可以开始的前置条件是否已满足
```
