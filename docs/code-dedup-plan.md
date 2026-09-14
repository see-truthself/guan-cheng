# 代码查重删腐方案

> 2026-09-02 制定。基于磁盘实况逐项验证（非报告原文），执行时按 Phase 顺序，每阶段跑一次烟测。

## 验证后的结论修正（与查重报告的差异）

| 报告说法 | 实际 |
|---|---|
| cli/storage/store.js 是死代码，可直接删除 | **错**。cli/soul/loop.js:80,101 在用（CONVERSATION_LOG 追加），是 ESM 适配层，保留 |
| server.js 946 行需拆分 | 已拆（49 行 + routes/ 4 文件） |
| DEFAULT_CONFIANT "完全复制" | 不是复制，是**不一致变体**（persona 六层 l0-l6 vs identity 三字段）。合并时以 persona 为准，是实质 bug 修复 |
| addChatBubble 两处片段重复 | 定义仅 chat.js:141 一处，sidebar.js:648 是调用。改注释即可 |

---

## Phase 1：零行为变化（先做，风险最低）

### 1.1 test-asr.js 归档
- **动作**：根目录 `test-asr.js` → `archive/`（9/1 的 4 字节哨兵诊断工具，package.json/scripts 均无引用）
- **保留**：scripts/test-asr-e2e.js（端到端可复用）
- **风险**：无

### 1.2 dotenv 统一抽 lib/env.js（顺带修 cwd 依赖）
- **现状**：llm.js:10 与 web-search.js:10 写法一致（resolve __dirname）；server.js:1 是第三种写法（相对 cwd 的 `['.env.local', '.env']`，cwd 依赖隐患）
- **动作**：
  1. 新建 `lib/env.js`：`require('dotenv').config({ path: [resolve(__dirname,'..','.env.local'), resolve(__dirname,'..','.env')] })`
  2. server.js:1 改 `require('./lib/env.js')`
  3. llm.js:10、web-search.js:10 改 `require('./env.js')`
- **风险**：低（模块缓存幂等，server.js 先加载顺序不变）

### 1.3 localDateStr 抽 lib/utils.js
- **现状**：lib/dreaming.js:27 与 lib/memory/obsidian-sync.js:241 各一份
- **动作**：
  1. 执行时先 diff 两处函数体，确认完全一致
  2. 新建 `lib/utils.js` 放 localDateStr（并导出）
  3. 两处删本地定义，改 require
- **风险**：低

### 1.4 promptHint 重名治理
- **现状**：heart.promptHint()（情绪提示）与 time.promptHint(lastActiveMs)（时间提示）同名不同义
- **调用点**：heart 的被 routes/chat.js:238、routes/misc.js:113 调用；time 的被 routes/chat.js:241 调用
- **动作**：heart.promptHint → heart.moodHint，同步改 2 个调用点（注释里 `heart.promptHint()` 示例一并改）
- **不动**：rhythm.js 返回对象里的 `promptHint` 字段（是数据结构，非函数重名）
- **风险**：低（调用点仅 2 处）

---

## Phase 2：合并去重（含一个实质修复）

### 2.1 services/identity.js 委托 persona.js（★★ 唯一实质修复）
- **问题**：DEFAULT_CONFIANT 两处不一致 → confidant.json 缺失时，buildSystemPrompt（走 persona）和 /api/confidant（走 identity）拿到两套兜底人格
- **动作**：
  1. 执行时先确认 persona.js 的 loadConfidant(projectRoot, mode) 的 basePath 拼法与 identity 的 CONFIDANT_PATH 一致，且 persona.js 不 require identity（无循环依赖）
  2. identity.js 删掉本地 `loadJsonSafe`、`DEFAULT_CONFIANT` 定义，改为从 `../lib/persona.js` 导入
  3. identity 保留自己的缓存壳（statSig 失效检查），内部委托 persona 的 loadConfidant(projectRoot, null)
  4. 兜底人格统一为 persona 六层版
- **引用点不动**：server.js:5、routes/misc.js:27 继续 require services/identity.js
- **风险**：中。执行后 curl /api/confidant 验证 + 临时改名 confidant.json 验证兜底路径

### 2.2 lib/memory-entry.js 合并进 lib/memory/index.js
- **现状**：sanitizeMemoryEntry 仅被 index.js 3 处（:22, :249, :475）+ 烟测引用
- **动作**：
  1. 函数体搬入 index.js，顶部 require 删除，三处调用不变
  2. 删 lib/memory-entry.js
  3. smoke-test.js 的 testMemoryEntrySanitizer 改 require `lib/memory/index.js`（index.js 需导出 sanitizeMemoryEntry）
- **风险**：低

### 2.3 lib/chat-input.js 归档
- **现状**：sanitizeChatMessages 后端未接线，仅烟测 testChatInputSanitizer 引用
- **动作**：文件 → archive/lib/；删除 smoke-test.js 中 testChatInputSanitizer 块
- **说明**：输入净化逻辑有价值但没接线；归档保留可捞回。若以后 routes/chat.js 需要输入净化，从 archive 找回
- **风险**：低

### 2.4 flash-ideas.js 委派 storage/store.js
- **现状**：flash-ideas.js:32,40 的 readAll/append 与 lib/storage/store.js 逻辑等价，但签名不同（dataDir vs filepath）
- **动作**：保留 flash-ideas 的函数名（调用点多），内部改为 `require('./storage/store.js')` 委托；确认 ensureDir 在 flash-ideas 其他处是否还用，用则留
- **风险**：低-中。执行时若发现实现有细微差异（trim/filter 行为），跳过此项并在此文件记录原因

---

## Phase 3：注释标注（不动逻辑）

1. **cli/storage/store.js** 头注释补一句"被 cli/soul/loop.js 引用，勿当死代码删"
2. **lib/speech.js:8 与 public/js/call/mouth.js:196** 的 stripMarkdownForSpeech：两处头注释互相指认（"前后端各一份，改动需同步"）
3. **public/js/sidebar.js:648** addChatBubble 调用处注释说明依赖 chat.js 先加载

---

## 不做清单（防误删）

- ~~cli/storage/store.js~~ → 活代码
- ~~lib/memory/index.js 与 cli/tools/memory.js 的 L1/L2/L3~~ → 正常委派适配层
- ~~stripMarkdownForSpeech 合并~~ → 前后端无构建管线，各自一份不可避免
- lib/memory/index.js:95 的 appendJsonLine 与 store.js 的 append 相似 → 不在本轮范围（涉及 memory 核心，改动面大）

## 验证方式（每 Phase 后执行）

1. `node scripts/smoke-test.js` 全绿
2. `node server.js` 启动无报错；curl /api/confidant 正常返回
3. 临时将 data/confidant.json 改名，curl /api/confidant → 应返回 persona 六层兜底（验证 2.1 修复），验完改回
4. CLI 冒烟：node cli/cli.js 起一条会话，确认 CONVERSATION_LOG 正常追加

## 执行纪律

- 不提交 git（等用户指令）
- 每项改完单独验证，不攒批
- 任何一项与方案假设不符（函数体不一致、引用点遗漏），停下来记录，不硬做
