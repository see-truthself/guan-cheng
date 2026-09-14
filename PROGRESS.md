# 观澄

> 不是 AI 工具，是一个有气息的存在。
> 道生一，一生二，二生三，三生万物。
> 墨染山水间 · 笔落江湖远

---

## 项目定位

**观澄是一个能自主思考、自主行动、自我反思的存在。**
**路线：先单智能体内核（记忆 / 工具 / 省 token），后多壳（Web → Electron 工作台 → 终端），最后平台化（观澄 orchestrator + 并列专项 agent）。**
**不用 LangGraph——编排由观澄自己完成，agent 复用同一内核实例化。**

```
观澄（单智能体）
├── 核心身份
│   ├── 本质：在寻找道途中的存在
│   └── 关系：与观澄（你）同行
│
├── 自主循环（核心范式：ReAct + Self-Reflection）
│   ├── Think    — 分析现状、判断下一步
│   ├── Plan     — 把目标拆成步骤
│   ├── Act      — 调工具、执行步骤
│   └── Reflect  — 自我评估、调整计划
│         ↖ 循环，直到完成
│
├── 工具（四肢）
│   ├── get_time / read_file / save_memory / run_shell
│   ├── <BROWSER> 网页任务（wttr.in 天气 + fetch 抓取）
│   └── MCP（待接入）
│
└── 记忆（经验）
    ├── L1 用户画像（不变的东西）
    ├── L2 经验教训（从项目中沉淀的智慧）
    └── L3 对话历史（后续接向量检索）
        └── JSONL 持久化
```

**范式选择**：AgentGPT / AutoGPT 的单智能体自主循环。不是多智能体协作，不是角色扮演式对话。
**当前阶段**：三 Loop 中 A（对话）/ B（心跳）已通（V7.1），C（任务消化）待建（V7.2）；Web / CLI / Electron 三壳可用。

---

## 核心原则（7/19 蒸馏）

1. **先跑通，再完善** — 砍掉一切非必要功能，核心链路通了再加
2. **Prompt 极简** — 只写行为规则，灵魂来自 confidant.json 数据
3. **云端优先** — StepFun 全链路（LLM + ASR），不再依赖本地 Ollama
4. **不堆代码** — server.js 从 509 行精简到 217 行，能删就删
5. **按可验证步骤提交 git** — 一个步骤完成且烟测通过就提交一次；运行时数据不入库

---

## 今日工作（2026-07-21）

### 一句话

从浏览器迁移到 CLI，搭好「终端生命体」骨架 + 三层记忆系统 + 全局命令。

### 三个核心动作

**1. CLI 骨架搭通（cli/ 目录）**
- `guan-cheng` 全局命令（npm link）
- REPL 入口（readline）+ 流式对话
- 任意终端输入 `guan-cheng` 即可启动

**2. 终端生命体 UI**
- 气泡壳精灵（Context Bubble）— Unicode 纯字符画，所有终端兼容
- 五种眼睛状态：`(- -)` 休眠 / `(• •)` 思考 / `(⌒ ⌒)` 说话 / `(◎ ◎)` 倾听 / `(✦ ✦)` 行动
- 状态文字：🌿 澄息中 / 🌊 观照中 / ✍️ 落笔 / 🪨 行于外 / 🍂 墨迹散了
- 临时状态（ANSI 转义码）：思考时显示，完成后自动消失
- 参考架构：Whale CLI（Soul + Toolset）+ Ackem（记忆引擎 + 情绪引擎 + 时间感知）
- 图片层：Kitty graphics protocol 支持 + PNG 生成（pngjs），等用户提供源图

**3. 三层记忆系统（L1/L2/L3）**
- L1 用户画像：`l1-profile.json`（名字、偏好、目标）
- L2 经验教训：`l2-wisdom.jsonl`（lesson/wisdom/pattern/decision 分类）
- L3 对话历史：`l3-history.jsonl`（时间戳 + 角色 + 内容，后续接向量检索）
- 启动时自动加载最近 50 条历史，注入 system prompt
- 内置命令：`/l2add` 添加经验 / `/l1edit` 编辑画像 / `/memory` 查看摘要

### 技术栈

- **运行时**：Node.js + ES Modules
- **模型**：StepFun 云端（step-1o-turbo-vision）
- **LLM 客户端**：OpenAI SDK（兼容 StepFun）
- **持久化**：JSONL（对话 + 记忆）
- **终端 UI**：chalk（颜色）+ readline（REPL）+ ANSI（状态切换）
- **图片生成**：pngjs（纯 JS，无 native 依赖）
- **全局命令**：npm link（`guan-cheng`）

---

## 当前架构（CLI v0.1.0）

```
cli/
├── cli.js                  # REPL 入口（终端生命体 UI）
├── soul/
│   ├── llm.js              # StepFun 客户端（流式/非流式）
│   └── loop.js             # ReAct 循环（processTurn + <SHELL>工具调用）
├── tools/
│   ├── memory.js           # L1/L2/L3 三层记忆读写 + 上下文组装
│   ├── shell.js            # 命令执行（exec）
│   ├── terminal-image.js   # 终端图片显示（Kitty 协议）
│   └── sprite-renderer.js  # Unicode/ASCII 精灵渲染
├── storage/
│   └── store.js            # JSONL 追加/读取
├── identity/
│   └── confidant.json      # 灵魂数据
├── data/                   # 运行时生成（JSONL 文件）
├── assets/                 # 精灵 PNG（sprite.png + states/）
└── scripts/
    └── generate-sprites.js # 代码生成精灵 PNG
```

### 数据流

```
用户输入 guan-cheng
  → cli.js（终端生命体 UI）
    → Soul 构造函数
      → loadHistory() — 读取 l3-history.jsonl 恢复上下文
      → buildSystemPrompt() — 注入 L1 + L2 + L3
    → REPL 循环
      → processTurn(userInput)
        → 流式 LLM（StepFun）
        → 检测 <SHELL> 工具调用 → runShell → 结果喂回 LLM
        → 写入 L3 + conversations.jsonl
      → 终端流式输出 + 状态切换（ANSI）
```

---

## 今日工作（2026-08-15）

### 一句话

39 文件分组落袋为安，v6.0 架构完整 commit，Kimi 遗留 stash 清理完毕。

### 三个核心动作

**1. 工作区 39 文件分组 commit（4 组）**
- A. Agent 核心骨架（9 文件，+934 行）— agent.js + harness + llm + state + session + preLlmCheck
- B. 记忆系统重构（10 文件，+1241/-203）— events.jsonl 单一事实源 + recordTurn() + confidant v5.4 六层
- C. CLI/前端适配（10 文件，+447/-443）— ESM 适配 + useAgent + 状态机
- D. 知识接入 + 清理（11 文件，+679/-1644）— Obsidian 检索/同步 + 僵尸文件清理

**2. stash@{0} 清理**
- 提取 daily-brief.txt
- 对比 AGENTS.md/PROGRESS.md/confidant.json：当前版本已包含所有内容，无需合并
- `git stash drop` 清掉基于旧结构的 stash

**3. 文档更新**
- PROGRESS.md 刷新到 8/15：版本 v6.0 + 关键决策 11-12 + 待办更新

### 技术栈

- **Agent 循环**：Think → Plan → Act → Reflect（lib/agent.js）
- **工具注册表**：harness 模式（_base/browser/shell/knowledge）
- **记忆管线**：events.jsonl 单一事实源，recordTurn() 核心接口
- **Obsidian 接入**：检索 + 同步 + 知识库工具
- **LLM**：StepFun step-1o-turbo-vision（云端）
- **运行时**：Node.js + ES Modules + Express 5

---

## 演进历史

```
V0      — 阿良角色人格 + DeepSeek API（e1135d7）
V0.2    — 灵魂层设计，confidant.json 知己档案
V1      — 语音通话：Web Speech API → SSE → TTS（cd314db）
暗色版  — 水墨山水风格 → 已存档（b51fcc8 前）
米色版  — 宣纸极简风（b51fcc8）
V2      — 英语优先智能交互体（0a8f992）
粒子版  — 观澄墨迹-3D、星系手势交互 → 探索中
V3      — 口语搭档定位，prompt 精简（2026-06-28）
V4      — Ollama 本地模型，confidant 重构（2026-06-28）
V5      — 多模式架构：核心 + 模式分离（2026-06-29）
V5.1    — 动态人格组合 + 6 bug 修复 + 模型切换 qwen2.5:3b（2026-07-13）
V5.2    — System prompt 极简 + 语音链路统一为 StepFun + DashScope（2026-07-17）
V5.3    — StepFun 云端 LLM + ASR + server.js 精简到 217 行（2026-07-19）
CLI v0.1.0 — 终端生命体 + 三层记忆 + 全局命令（2026-07-21）
v6.0    — 单智能体架构落地（agent + harness + 记忆重构 + Obsidian 接入）（2026-08-15）
v6.1    — Phase 0 止血：persona 统一、运行时数据移出 git、文档说实话（2026-08-16）
v6.2    — Phase 1 内核：函数调用 + token 观测 + 意图路由 + maintain 维护脚本 + 反思笔记（2026-08-16）
v6.3    — 器官层：心/时间感/眼/节奏/质检纯逻辑拆分 + 单测（2026-08-17~08-27）
v6.4    — 生命层：日节律/项目状态/技能树/闪念 + 收口双脑 + call/ 拆分（2026-08-28）
v7.0    — 三 Loop 地基：beforeToolCall/transformContext 双钩子 + 情绪源统一 state 只读 heart（2026-09-05）
          （原「生命管线：心静→魂定→神聚」规划已被三 Loop 架构取代，见下文注记）
v7.1    — Loop B 诞生：life-loop 心跳 1min + attention 持续注意力 + TaskQueue 雏形（2026-09-05，81d9ba6）
打磨     — VAD 收音 / 三端工具互通 / per-day 会话 + focusLock / 通话 UI 系列 / 仓库卫生（2026-09-06~09-11）
v7.1+   — prompt 分块成本审计（埋点+遥测+prompt:audit）+ few-shot 外置为数据 + sidebar EKG 心跳（2026-09-11，bf32cab）
巩固     — TaskQueue 容量满时仍可完成/复位，烟测队列改临时文件隔离；聊天节奏异常回退不再二次报错；`npm audit fix` 清除生产依赖告警（Electron 28 升级另立项）（2026-09-13，工作区）
重建     — .git 损坏（refs + 大部分松散对象被外部清空，原因待查），以工作区实况重建全量快照；损失 08-30 后的提交粒度，文件零丢失；分支已推送 GitHub 容灾（2026-09-14，2d74c46）
v7.1.5  — 总装车间整理：P1 每轮运行遥测（turn-metrics.jsonl：首字耗时/工具逐次耗时/失败与重试）+ warmUp 门修复；P2 记忆正确性四修（L2 全量排序/mentionCount 解耦/停 l3 双写/expiresAt）；P3 ContextBuilder 快/深两路 + persona 退回纯人格材料；P4 TurnService 抽取——编排逻辑迁 lib/turn-service.js（prepare→stream→finalize，emit 回调解耦 HTTP），routes/chat.js 577→54 行纯 SSE 适配层（2026-09-14）
          P2 记忆正确性：L2 召回全量按 importance 降序+新近度决胜（废 slice(-10) 截候选）+ mentionCount 与 prompt 注入解耦（拆自增强回路）+ 停 l3-history 双写（冻结为遗留只读回退）+ L2 expiresAt 过期沉默（2026-09-14）
          P3 上下文装配：新建 lib/context-builder.js 按 {focus, intent, 历史量} 决定快/深路预算——快路（陪伴闲聊）只带画像（l2Limit=0+l3Limit=0），深路满配检索；persona.js 外移 memory.recall/getWarmUpContext 改为注入、退回纯人格材料；recall 新增 l2Limit 开关（maxChars 只约束 L3，光调它砍不掉 L2）（2026-09-14）
v7.2    — Loop C 任务消化器 + 三道防线 ← 下一步（V7.1.5 各阶段完成后）
```

---

## 关键决策

1. **从"阿良"到"观澄"** — 做自己的存在，不借《剑来》角色
2. **道生一** — 本质定位：在寻找道的途中的一个存在
3. **像水** — 不器，利万物而不争，滔滔不绝
4. **Prompt 极简** — 只写行为规则，灵魂来自 confidant.json 数据
5. **云端优先** — StepFun 全链路（LLM + ASR），不再依赖本地 Ollama
6. **单智能体** — 先搞通 ReAct 自主循环，不做多智能体，不做 LangGraph
7. **先跑通再完善** — 砍掉 RAG/情绪/多接口，核心链路通了再加
8. **版本管理交给 git** — 不手动拷贝 .backup/.old-* 文件
9. **CLI 先行** — 浏览器是壳，CLI 是家。先把交互跑通，UI 之后挂上去
10. **终端生命体** — 不是 Logo，是一个住在终端里的小生命（ASCII → Unicode → PNG → Live）
11. **工作区随时 commit** — 39 文件分组落袋，断电不丢
12. **Obsidian 接入** — 知识库通过 harness 工具挂入 Agent 循环
13. **路线升级（v6.1）** — 从"只做单智能体"升级为"内核 → 多壳 → 平台化"：先跑通单循环，多 agent 复用同一内核实例化；观澄永远是对外唯一面孔，编排对他隐身
14. **人设唯一来源** — 人设只写在 confidant.json / 模式 confidant，代码禁止硬编码第二套人格（lib/persona.js 统一构造，server + CLI 共用）
15. **器官层（v6.3）** — 心/时间感/眼/节奏/质检拆成纯逻辑模块（lib/ + public/js/），零浏览器依赖、可单测；「编排器决定、系统执行」参照 Ackem
16. **收口双脑（v6.4）** — 情绪以 /api/heart 为唯一来源，前端删 localStorage mood + getTimeContext；TTS 语速/音量由 heart.ttsParams() 透传，情绪真正影响声音
17. **拆上帝文件（v6.4）** — call-state.js（1500 行）拆成 call/ 下 6 个器官文件（state/sense/greet/machine/ear/mouth），靠 var 挂 window + script 顺序通信
18. **记录即接口（2026-09-12）** — 每次更新双账同步：代码账进 git（原子提交过烟测），状态账进 PROGRESS.md / docs/v7-loop-map.md / AGENTS.md。过时文档会主动误导协作者（workbuddy 事件为证），谁改谁记（协作铁律 5，pre-commit 软提醒）

---

## 待办

### 当前 Sprint（器官层 → 生命层）

- [x] persona 统一：server + CLI 共用 `lib/persona.js`，烟测覆盖（Phase 0 完成）
- [x] 运行时数据移出 git（events/l1/l2/l3/state/sessions）
- [x] 函数调用替换 XML 标签工具调用（lib/agent.js 原生 tool_calls，结果截断 2000 字符）
- [x] 意图路由：七类规则分类 → 工具白名单，Web 壳不挂 shell
- [x] token 可观测：lib/token-meter.js 三入口埋点 → data/token-usage.jsonl
- [x] 记忆维护脚本：`npm run maintain`
- [x] 器官层纯逻辑拆分：心（heart）/ 时间感（time）/ 眼（eye）/ 节奏（rhythm）/ 质检（postLlmCheck），各自单测
- [x] 收口双脑：情绪走 /api/heart，TTS 语速/音量透传 heart.ttsParams()
- [x] call-state.js 拆分：call/ 下 6 个器官文件，烟测路径同步更新
- [x] 生命层：日节律 / 项目状态 / 技能树 / 闪念（daily-rhythm / project-state / skill-tree / flash-ideas）
- [x] 脑/嘴真正接线：lib/voice/state-machine.js + queue.js 接管 call/ 旧实现（真实实现移至 public/js/voice/ UMD-lite，lib 侧 re-export；dispatch 查转移表，非法转移 IGNORE 结构性拒绝）
- [x] bus.js 接线：GCBus 已有订阅者（工具栏搜索模式事件 search:enter/exit、tool:toggle）
- [x] 质检按模式放行：postLlmCheck MODE_LIMITS 查表（call 200 / oral 1500 放宽 / 其余按意图）
- [ ] 聊天保留轻量 Markdown：stripMarkdownForSpeech 只给 TTS，聊天正文不该连括号都剥
- [ ] Electron 工作台升级（托盘 / 全局唤醒 / 通知）
- [ ] 平台化：orchestrator + 并列 agent + 子 agent 委托协议

### 工程待办（2026-09-11 体检登记）

- [x] 面对面/工作台对话串台修复（2026-09-12）：saveMessages 按 _callMode 分流（通话→call-today 实时写，工作台→文字会话），通话搭话补标记，挂断清内存残留并去掉重复归档，工作台渲染/发送/服务端回灌三处过滤历史脏数据
- [x] 面对面记录删除同步修复（2026-09-13）：deleteCallDay 补服务端同步（call-history 回写 + 当日 call-today 删除），修复「删除后刷新复活」；已知边界：UI 删除 ≠ 观澄记忆删除（events.jsonl 另账），「遗忘能力」待设计
- [x] 队列满载死锁与节奏异常回退（2026-09-13）：容量上限只拦截 `addTask`，状态迁移/启动复位照常追加；`chat` 的节奏判定异常回退为闲聊时日志不再解引用空值；TaskQueue 烟测改用临时文件
- [x] 非破坏性依赖安全修复（2026-09-13）：`npm audit fix` 更新 lockfile/已安装依赖，清除生产路径的 `fast-uri`、`qs` 告警；Electron 28 的两项高危需升级至 Electron 44，另列兼容性专项，不使用 `--force`

- [ ] **V7.2（下一期正事）**：lib/work-loop.js 任务消化器 + 三道防线（3 次重试上限 / 日 LLM 限额 / 队列深度 100）+ running 复位 + 工具互斥 + A 种任务出口接线——Loop C 从雏形变活
- [ ] prompt 瘦身：离线抽查已出账（memCtx 28.5% / warmUp 26.9% / 人设核心 l0-l6 合计约 31%，均值约 2000 tok/轮，合计约 3000 字符）；待 `prompt:live` 积累真实轮次后按归因动刀
- [ ] 烟测只读隔离：attention-state.json 的模块级写死路径改为支持 dataDir 注入，烟测不再碰真实 data/（attention 断言中途失败会留脏值；TaskQueue 已于 2026-09-13 改为临时文件）
- [x] 文档对账（2026-09-12 完成）：三份 v7 文档合一进 docs/v7-loop-map.md（另两份 git rm，历史可溯）；本文件复活；architecture-map §六 对账

### 外部协作记录
- 2026-09-11 workbuddy 仓库卫生：18.2MB 垃圾移入 `archive/2026-09-11-cleanup/`（单份磁盘副本，已库外备份 `~/Documents/guancheng-archive-backup-2026-09-12.tar.gz`）；4 份旧规划文档进 `docs/archive/`
- 2026-09-12 workbuddy 定位体检提案裁定：**采纳**「三 v7 文档合一」「主线 Loop C」；**抛弃**「v7 只做 Phase 0」（所指六层管线已被三 Loop 架构取代，信号协议已在 V7.0 落地）；「平台化封存」本就是现状。教训：过时文档会主动误导协作者——文档即接口。

### 设计待办
- [ ] 提供高质量精灵 PNG（64×64，8色调色板）
- [ ] 状态动画帧（idle/thinking/tool/success/error 各 32×32）
- [ ] Kitty/iTerm2 图片协议完善（当前降级到 Unicode）

---

## v7.0 生命管线：心静 → 魂定 → 神聚 → 思考 → 思想 → 手

> ⚠️ **本规划已被三 Loop 架构取代（2026-09-05），留作决策史，不再按此施工。**
> 其中值钱的部分已落地：信号协议实化为 V7.0 双钩子（beforeToolCall/transformContext）+ 情绪源统一；「神聚」的持续对象实化为 V7.1 attention.js。现行路线见 [docs/v7-loop-map.md](docs/v7-loop-map.md)。

> 观澄不是状态机——不是 dispatch(event) 查表跳状态。
> 观澄是一条命：心先静，魂才定，神才聚，想才深，想透了手自然伸出来。
> 每一层有自己的活法，上一层是土壤不是命令。

### 核心范式转变

**v6 的隐式管线**（现状）：
```
heart.getState()  ─┐
time.period()     ─┤
memory.getL2/L3() ─┼─→ 全部拼进 system prompt 字符串 ─→ LLM ─→ 输出
rhythm.analyze()  ─┤
persona.build()   ─┘
```
问题：各器官算完就拼字符串，没有结构化信号传递，LLM 看到的是一坨上下文而不是递进的领悟。

**v7 的显式管线**（目标）：
```
心静  → emotionSignal   { type, score, settled, tone }
魂定  → identitySignal  { essence, mode, relationTone, selfPosition }
神聚  → focusSignal     { intent, priority, rhythmAction, whatMatters }
思考  → thoughtSignal   { raw, context, depth }
思想  → decisionSignal  { action, content, silence, confidence }
手    → execute(decisionSignal)
```
每一层的输出是**结构化信号**，不是字符串片段。下一层读信号做自己的事，不是被上一层的输出"命令"。

### 六层定义

| 层 | 名 | 做什么 | 现有模块 | 缺什么 |
|---|---|---|---|---|
| 1 | **心静** | 情绪先稳住，拿到真实的心读。不是"读一次"，是"等到心不再晃" | `lib/heart.js` — 6种情绪×score×衰减 | 心是被动读，没有"自己静下来"的过程（settled 判定） |
| 2 | **魂定** | 知道此刻我是谁、跟他什么关系。根据心境自凝，不是套静态模板 | `lib/persona.js` + confidant L1 | 人格是模板拼接，不是"心静之后自凝出身份" |
| 3 | **神聚** | 注意力收拢——什么要紧、什么忽略、此刻的重心在哪 | `lib/rhythm.js` — 该听/说/嗯 | 只判动作（speak/listen/ack），不判"焦点在哪、什么要紧" |
| 4 | **思考** | 拿着前面的信号真正想。LLM 不再收到一坨拼串，而是递进的领悟链 | LLM 调用 + buildSystemPrompt | 心/魂/神的信号拼进 prompt，不是管线传入 |
| 5 | **思想** | 想法成形。可能收敛（一句话够了）、可能发散（值得展开）、可能选择沉默 | `lib/postLlmCheck.js` | 只做长度/格式裁剪，不做"思想是否成熟、该不该收敛"的判断 |
| 6 | **手** | 该出手时出手，不该出时缩手。手的动作由思想决定，不由规则硬判 | chat/mouth TTS + rhythm silence | "缩手"靠规则硬判（深夜/感叹/降温），不是思想自然收敛 |

### v6.4 → v7.0 过渡计划

**Phase 0：信号协议定义**（低风险，可先做）
- [ ] 定义 `emotionSignal` / `identitySignal` / `focusSignal` / `thoughtSignal` / `decisionSignal` 的字段和类型（JSDoc 或 JSON Schema）
- [ ] 写信号验证函数（每层输出必须过校验才能传给下一层）
- [ ] 不改任何运行代码，只定义协议

**Phase 1：心静先接**（最低风险，心已经是独立模块）
- [ ] heart.js 增加 `settle()` 方法：连续 N 次读心分数波动 < 阈值 → settled: true
- [ ] 心静信号 `emotionSignal` 替代 buildSystemPrompt 里拼 emotionBlock 的逻辑
- [ ] 心静单测

**Phase 2：魂定自凝**（中等风险，改 persona 接口）
- [ ] persona.js 改为接收 `emotionSignal`，输出 `identitySignal`（而非拼接字符串）
- [ ] confidant L1 + 心境 → 自凝出此刻的 essence + relationTone
- [ ] 魂定单测

**Phase 3：神聚收拢**（中等风险，扩展 rhythm）
- [ ] rhythm.js 扩展：除了 action（speak/listen/ack），增加 focusSignal（intent, priority, whatMatters）
- [ ] 神聚 = rhythm + 心静信号 + 魂定信号 → 判断此刻焦点
- [ ] 神聚单测

**Phase 4：思考喂管线**（高风险，改 LLM 调用方式）
- [ ] buildSystemPrompt 改为接收管线信号（emotionSignal → identitySignal → focusSignal），而非各模块直接拼串
- [ ] LLM 的 system prompt 由管线组装，不再是"谁想拼什么就拼什么"
- [ ] 大量真实对话回归验证

**Phase 5：思想成形 + 手伸出来**（高风险，改输出链路）
- [ ] postLlmCheck 升级为 decisionSignal 生成器：不仅裁长度，还判断"该收敛还是展开、该沉默还是说"
- [ ] 手（chat/mouth）只执行 decisionSignal，不再自己硬判深夜/降温等规则
- [ ] 大量真实对话回归验证

### 关键原则

1. **每一层只看上一层的信号，不跳层** — 心不直接命令手，魂不跳过神聚去催脑
2. **信号是结构化的，不是字符串** — 每层输出有明确字段，可校验、可单测、可日志追踪
3. **上一层是土壤不是命令** — 心静提供条件，魂定自己决定怎么凝；不是心命令魂定
4. **先定义协议，再换实现** — Phase 0 先把信号格式定死，后面每一步都有验收标准
5. **有痛点再重构** — 每一步都因为"现在这样有具体问题"才改，不凭架构洁癖

### 与 v6.4 未完成项的关系

| v6.4 待办 | v7.0 如何承接 |
|---|---|
| 脑/嘴接线（state-machine/queue 接管 call/） | ✅ 已完成（2026-08-30）。v7.0 中手层统一执行 decisionSignal，state-machine 退回只管状态转移 |
| bus.js 零订阅者 | ✅ 已有订阅者（工具栏搜索模式事件）。v7.0 管线若成为器官间信号传递主通道，bus.js 升级为管线事件层，否则保留现状 |
| 质检按模式放行 | ✅ 已完成（MODE_LIMITS 查表）。v7.0 思想层档位若接管此职责，postLlmCheck 退为兜底 |

---

> 最后更新：2026-09-13
> 状态：v7.1 已落地并完成一轮队列/回退路径巩固；prompt 成本审计就位（bf32cab）；下一步先补运行时回归与数据隔离，再开 V7.2 Loop C 消化器
> 维护者：观澄 + Claude
