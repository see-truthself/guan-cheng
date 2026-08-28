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
**当前阶段**：CLI 版已通，终端生命体 UI 已搭，下一步完善 Loop + MCP。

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
v6.4    — 生命层：日节律/项目状态/技能树/闪念 + 收口双脑 + call/ 拆分（2026-08-28）← 当前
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
- [ ] 脑/嘴真正接线：lib/voice/state-machine.js + queue.js 接管 call/machine.js + call/mouth.js 的旧实现（现在两套并存）
- [ ] bus.js 接线或删除：GCBus 目前零订阅者，要么让器官走事件总线，要么删掉
- [ ] 质检按模式放行：postLlmCheck 400 字 verbose 对写作/英语陪练过狠，需按 mode 区分
- [ ] 聊天保留轻量 Markdown：stripMarkdownForSpeech 只给 TTS，聊天正文不该连括号都剥
- [ ] Electron 工作台升级（托盘 / 全局唤醒 / 通知）
- [ ] 平台化：orchestrator + 并列 agent + 子 agent 委托协议

### 设计待办
- [ ] 提供高质量精灵 PNG（64×64，8色调色板）
- [ ] 状态动画帧（idle/thinking/tool/success/error 各 32×32）
- [ ] Kitty/iTerm2 图片协议完善（当前降级到 Unicode）

---

> 最后更新：2026-08-28
> 状态：v6.4 生命层（器官纯逻辑拆分 + 收口双脑 + call/ 拆分 + 日节律/项目/技能/闪念）
> 维护者：观澄 + Claude
