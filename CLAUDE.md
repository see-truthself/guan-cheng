# CLAUDE.md

This file provides guidance when working with this project.

## 项目定位

观澄智能交互体。不是阿良角色复刻，也不是通用 AI 助手，而是观澄自己的数字存在：宣纸上的一团墨，日常用于陪伴、思维陪练、写作反馈和英语口语练习。

长期路线（分阶段，勿跳步）：

1. **内核**：单智能体循环 + 分层记忆 + 工具/技能路由 + token 可观测
2. **交互壳**：Web 聊天/通话 → Electron 工作台 → 终端 REPL
3. **平台化**：观澄作为 orchestrator 指挥并列专项 agent（含子 agent）

平台化路线详见 [docs/guancheng-platform-roadmap.md](docs/guancheng-platform-roadmap.md)。

## 常用命令

```bash
npm.cmd start       # Windows PowerShell 推荐：Web 服务 (port 3000)
npm.cmd run smoke   # 烟测（无网络依赖，沙箱环境下也能跑）
node server.js      # 直接启动服务
guan-cheng          # CLI 模式（需在 cli/ 下 npm link）
npm.cmd run desktop # Electron 桌面壳
```

项目暂无 lint/build 流程。当前验证入口是 `scripts/smoke-test.js`。

## 架构

```text
三个壳（共用同一内核）：
  Web      public/index.html（宣纸水墨 UI）
             ├─ 聊天模式（默认）：textarea -> /api/chat SSE，支持停笔/工具过程可视化
             ├─ 通话模式：MediaRecorder -> /api/voice/asr -> /api/chat SSE -> TTS queue
             └─ 墨迹 Canvas：随状态变化
  CLI      cli/cli.js -> cli/soul/loop.js（ESM 适配器，委托内核）
  Desktop  desktop/main.js（Electron，加载本地服务）

内核 lib/（CLI + Web + Desktop 共用）：
  ├─ lib/persona.js          统一人格/系统提示词构造（六层 + 模式层 + 记忆 + warm-up）
  ├─ lib/agent.js            Agent 循环核心（ReAct + OpenAI 原生 function calling）
  ├─ lib/router.js           意图路由：七类规则分类 → 工具白名单（省 token 第一跳）
  ├─ lib/token-meter.js      token 用量估算与记录（data/token-usage.jsonl）
  ├─ lib/maintain.js         记忆维护：蒸馏/去重/归档/token 周报/体检/反思（L4 回流）
  ├─ lib/harness/            工具注册表（knowledge / shell / browser）
  ├─ lib/llm.js              LLM 客户端（streamChat / streamRaw / complete，统一 token 埋点）
  ├─ lib/memory/             三层记忆：L1 画像 / L2 经验 / L3 对话（events.jsonl 单一事实源 + BM25 召回 + Obsidian 同步）
  ├─ lib/state.js            关系状态
  ├─ lib/session.js          会话 warm-up
  ├─ lib/obsidian-retrieval.js  Obsidian 知识检索（L4）
  │
  │  —— 器官层（纯逻辑，零浏览器依赖，可单测）——
  ├─ lib/heart.js            心：情绪状态机 + 衰减 + 涌现 + TTS 参数映射
  ├─ lib/time.js             时间感：时段/重逢/沉默检测/主动搭话策略
  ├─ lib/rhythm.js           节奏：回合感知引擎（心+时间+回合序列 → 听/说/嗯 + 停顿时长）
  ├─ lib/postLlmCheck.js     回复质检：检出「作为AI」等出戏话，按意图/模式放行 verbose 阈值
  ├─ lib/daily-rhythm.js     日节律：早间简报 + 晚间复盘
  ├─ lib/project-state.js    项目状态追踪（「我在做什么」）
  ├─ lib/skill-tree.js       技能树（「我会什么」+ 熟练度）
  ├─ lib/flash-ideas.js      闪念捕捉（灵光一现 → 可升格 L2，过期遗忘）
  ├─ lib/preLlmCheck.js      前置检查（红线/DND 免 LLM 快速应答）
  ├─ lib/web-search.js       网页搜索链（Tavily→千帆→SearXNG→DuckDuckGo）+ 正文提取
  ├─ lib/voice/              语音纯逻辑 re-export（真身在 public/js/voice/，UMD-lite）
  └─ lib/senses/eye.js       眼 re-export（真身在 public/js/senses/eye.js，UMD-lite）

server.js（873 行）
  ├─ StepFun 云端 LLM
  ├─ /api/chat，SSE 流式对话（Agent 模式，Web 壳挂 knowledge + browser）
  ├─ /api/voice/asr，StepFun 语音识别（前端 base64 JSON 传输）
  ├─ /api/dashscope-tts，DashScope CosyVoice（透传 heart 的 rate/volume）
  ├─ /api/rhythm，对话节奏判断（沉默时「该不该接话」的 LLM 轻量兜底）
  ├─ /api/heart，心状态；/api/time，时段；/api/confidant，档案；/api/history，历史
  ├─ /api/project，项目状态；/api/flash，闪念；/api/skills，技能树
  ├─ /api/morning-brief，早间简报；/api/evening-review，晚间复盘
  ├─ /api/search，网页搜索；/api/knowledge，Obsidian 检索；/api/mcp，MCP（待接入）
  └─ /api/health，健康检查

前端 public/js/（浏览器脚本，无构建工具，按 <script> 顺序加载）：
  ├─ ink-engine.js           墨迹渲染
  ├─ senses/eye.js           眼（UMD-lite，纯逻辑）
  ├─ rhythm.js               对话节奏决策（纯逻辑，通话沉默搭话）
  ├─ voice/bus.js            器官事件总线（GCBus，工具栏 search/tool 事件已接线）
  ├─ voice/state-machine.js  脑（UMD-lite，状态机核心）
  ├─ voice/queue.js          嘴（UMD-lite，TTS 队列纯状态）
  ├─ call/state.js           通话系统共享状态（callMachine + ttsQueue 实例，唯一真相源）
  ├─ call/sessions.js        多会话（面对面历史与文字对话隔离存储）
  ├─ call/sense.js           眼：摄像头感知
  ├─ call/greet.js           问候
  ├─ call/machine.js         脑：dispatch 状态机 + 接听/挂断
  ├─ call/ear.js             耳：录音 + ASR + 打断 + 沉默节奏
  ├─ call/mouth.js           嘴：TTS 队列 + 字幕 + 发送 + stripMarkdown
  ├─ chat.js                 文字聊天（停笔/工具过程可视化/search 模式）
  ├─ sidebar.js              侧栏（心/能力/记忆/项目 + 历史面板 + 工具栏）
  └─ app.js                  模式切换
```

## 关键设计

**系统提示词**：`lib/persona.js` 的 `buildPersonaPrompt()` 统一构造，server 与 CLI 共用，人设不硬编码在代码里。从 `data/confidant.json` 读六层（essence / nature / persona / emotion / time / discipline / boundary），支持 `data/modes/<mode>/confidant.json` 模式覆盖；模式专属层支持 `content` 直出和 `chunks` 关键词检索两种形态。

**记忆**：`lib/memory/index.js`。`events.jsonl` 是单一事实源（只追加），`l1-profile.json` / `l2-wisdom.jsonl` 为权威数据，`l3-history.jsonl` 是兼容缓存。召回走 `recall()` 按字符预算分层填充（L1 ≤300、L2 ≤300、L3 占剩余预算，BM25 半衰期 14 天）。Obsidian 同步走 `lib/memory/obsidian-sync.js`（先 preview 后 apply）。运行时数据全部 gitignore，不入库。

**Agent 循环**：`lib/agent.js`，OpenAI 原生 function calling（`tool_calls`），最多 8 步，同组工具调用连续 3 次强制停止，工具结果截断 2000 字符。工具白名单由 `lib/router.js` 按意图挂载：Web 壳不挂 shell，终端壳可全量。

**token 可观测**：`lib/token-meter.js` 在 llm.js 三个入口统一埋点，估算规则为中文 0.8 token/字、其余 1 token/4 字符，记录到 `data/token-usage.jsonl`。周报看 `npm run maintain report`。

**记忆维护**：`npm run maintain`（幂等，支持 `--dry-run`）——distill 会话蒸馏（信号词规则，零 token 成本）、dedupe L2 去重（先自动回填旧条目 fingerprint，无指纹条目绝不参与去重）、archive events 按月归档、reflect 反思笔记写入 Obsidian（L4 回流）、report token 周报、health 体检。定时任务直接调 `all`。

**ASR**：前端 MediaRecorder 录音（webm/opus）→ base64 → POST /api/voice/asr → StepFun stepaudio-2.5-asr → 返回文字。替代浏览器 Web Speech API。根因备忘见 [docs/ops-notes.md](docs/ops-notes.md)。

**TTS**：DashScope CosyVoice 声音复刻（阿里云百炼）。按句切分，完整句子立即排队播放，`done` 标志防双重触发。

**通话状态机**：`IDLE -> LISTENING -> PROCESSING -> SPEAKING -> LISTENING`

## 注意

- Express 5.x，不是 4.x。
- `.env` / `.env.local` 已 gitignore，密钥只放本地环境变量。
- `public/js/call/` 是非模块脚本，靠 `var` 挂 window + `<script>` 顺序通信（state → sense → greet → machine → ear → mouth）。加文件或改依赖顺序时，先更新 `public/index.html` 的加载顺序，再跑 `npm run smoke`（`testBrowserScriptBundleSyntax` 会拼成单 bundle 检查重名声明）。
- 提交时机：一个可验证的步骤完成后提交一次；运行时数据（events/l1/l2/l3/state/sessions）不入 git。
- 环境事实（ffmpeg 路径、Node 版本等）记在 [docs/ops-notes.md](docs/ops-notes.md)，改环境就更新它。
