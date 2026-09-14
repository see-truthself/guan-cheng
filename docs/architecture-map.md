# 观澄架构图（2026-09-03，按当前代码绘制）

> 本图取代 AGENTS.md / PROGRESS.md 中的过时架构描述（如 server.js 818 行——实际已瘦身至 49 行）。
> 绘制基准：commit `4ad52a7`（分支 fix/llm-retry-logging）。2026-09-12 局部对账：§六 Loop B 已接线；三 Loop 权威路线见 docs/v7-loop-map.md。

## 一、全景分层

```
┌─ 壳层（多种形态，同一个内核）──────────────────────────────────────┐
│  Web (public/)              CLI (cli/)              Electron (desktop/)  │
│  index.html + js/           guan-cheng REPL          桌面壳，复用 server   │
└──────┬─────────────────────────┬──────────────────────┬─────────────┘
       │ HTTP + SSE              │ 进程内直调 lib/       │
┌──────▼─────────────────────────▼──────────────────────▼─────────────┐
│ 服务端·魂壳分离后  server.js（49 行，只做装配，不含业务）                 │
│   routes/  chat(SSE 对话)  voice(ASR/TTS)  memory(knowledge)  misc(杂项) │
│   services/  identity(身份加载)  ffmpeg(音频)                            │
└──────┬──────────────────────────────────────────────────────────────┘
       │
┌──────▼─ 器官层 lib/ ────────────────────────────────────────────────┐
│ 循环核心   agent.js  ReAct：Think → Act → 工具 → 回注 → 停              │
│ 意图路由   router.js      人格唯一来源  persona.js ← data/confidant.json │
│ LLM 通道   llm.js  StepFun 流式 + token 埋点 + describeLlmError          │
│ 感知器官   heart.js 心   time.js 时间感   rhythm.js 节奏   senses/eye    │
│ 质检把关   preLlmCheck(快答)  postLlmCheck(说教/列点检测)                 │
│ 四肢工具   harness/(knowledge · shell · browser)  web-search.js 回退链   │
│ 记忆器官   memory/(L1 画像 · L2 智慧 · L3 对话 + BM25 召回)               │
│ 外挂知识   obsidian-retrieval(L4 检索)  obsidian-sync(显式同步)           │
│ 长期关注   project-state  flash-ideas  skill-tree  daily-rhythm  dreaming│
│ 关系状态   state.js  session.js(warm-up)  storage/store.js(JSONL)        │
└──────┬──────────────────────────────────────────────────────────────┘
       │
┌──────▼─ 数据层 data/（运行时数据不入 git）───────────────────────────┐
│ confidant.json 六层身份+模式映射    events.jsonl ← 唯一事实源           │
│ l1-profile / l2-wisdom / l3-history sessions  ui-store  token-usage    │
└────────────────────────────────────────────────────────────────────┘
```

## 二、一轮对话的生命线（Loop A：回应）

```
你发消息 → POST /api/chat
 ① 守门   乱码检查 · preLlmCheck 快答（跳过 LLM）
 ② 入忆   用户消息写 events.jsonl；与旧记忆矛盾 → 自动归档或复核提示
 ③ 感知   heart 心绪起伏 · time 时辰 · rhythm 节奏决策（说 / 听 / 停顿）
 ④ 神聚   focus = 陪伴 / 陪练 / 写作 / 闲聊 → 按焦点门控检索与工具
 ⑤ 路由   router.classify 意图 → 工具白名单
 ⑥ 组装   persona 六层身份 + 项目/灵感/技能/L4 笔记 → system prompt（~2900 token）
 ⑦ 思考   agent.js ReAct 循环 ↔ harness 工具（knowledge/browser 可多步）
 ⑧ 落笔   SSE 整句流回；首字前失败自动重试一次（4ad52a7 修复）
 ⑨ 回甘   postRound：状态/心更新 → 质检 → 回复入记忆 → session 留 warm-up
```

## 三、器官层的真实接线（关键：逻辑住在哪）

**器官之间零横向调用**（grep 验证：heart / rhythm / time / state / session /
router / 两个 check 互相都不 require）。全部编排逻辑集中在 `routes/chat.js`
一个文件里——它 import 了 18 个器官模块（chat.js:8-29），每轮按写死的行序调用。

```
                    ┌─────────────────────────────────────────────┐
 POST /api/chat ───►│ routes/chat.js = 唯一指挥（18 个器官的接线员） │
                    │ 388 行顺序编排；进程级单例也寄生在此(34-39行)   │
                    └─────────────────────────────────────────────┘
  守门   preLlmCheck ──快答──► 直接返回
  入忆   memory.recordTurn · findConflicts（矛盾 → 归档/复核）
  感知   heart(单例) · time(单例) · rhythm ── listen → 沉默返回
  神聚   focus ──门控──► obsidianRetrieval / project / flash / skill
  路由   router.classify ──► 工具白名单
  组装   persona.buildSystemPrompt ◄── persona 自己拉 memory 召回 + session warm-up
  思考   agent.turn(注入 buildSystem 闭包 + 回调)
           agent 内部只认识两个东西：llm.streamRaw + harness
           （不认识 heart / rhythm / router / memory；
             循环内唯一自主行为：工具结果 lazy require memory.recordTurn）
  落笔   SSE 整句缓冲（首字前失败自动重试一次）
  回甘   postLlmCheck → state.updateState → heart.perturb
         → memory 写回复 → session.saveSessionTurn
```

结构性结论：

1. **逻辑不是没有，是全部集中在一处**——器官层是纯函数零件库，chat.js 是总装车间。
   改任何对话流程都要动这个 388 行文件，这是"感觉乱"的真实来源。
2. **agent.js 是刻意隔离的**（streamFn 可注入，烟测就是这么测它的），好测试，
   但心/节奏/神聚对 Agent 循环完全不可见——它们只活在 chat.js 的临时变量里。
3. **进程级状态寄生在路由文件**：heart、timeSense、selfCorrectionHint 是
   chat.js 模块级单例，不是独立器官；服务重启才落盘/恢复。
4. 唯一例外是 persona.js：它自己拉 memory + session，是组装者而非被动零件。

这正好是 V7 计划里 Runtime Context 想解的问题；渐进式解法是先把 chat.js 的
编排提成 `lib/cortex.js`（器官按固定次序组装成管线），route 退化成 HTTP 壳，
器官本身一行不用动。

## 四、记忆体系（谁读谁写）

```
              唯一事实源
          data/events.jsonl
           │        │         │
      BM25 召回   蒸馏/去重/归档   最近对话注入
           │     (npm run maintain)  │
     L3 l3-history   │        session warm-up
                     └→ L2 l2-wisdom（智慧）  L1 l1-profile（画像）

     Obsidian Vault ──► obsidian-retrieval (L4，按 focus 门控)
              ▲
              └── obsidian-sync（显式 preview → apply，不自动写）
```

## 五、关键文件职责（已按重构后现状更新）

| 文件 | 职责 |
|------|------|
| `server.js` | 49 行，只做装配：静态资源 + 挂 4 个路由 + startServer（desktop 复用） |
| `routes/chat.js` | SSE 对话主链：感知→神聚→路由→组装→Agent→回甘，全流程编排 |
| `routes/voice.js` | ASR / ASR 诊断 / DashScope TTS |
| `routes/memory.js` | /api/knowledge：档案与笔记检索 |
| `routes/misc.js` | health / project / flash / morning-brief / evening-review / skills / time |
| `services/identity.js` | 核心身份加载（loadConfidant） |
| `services/ffmpeg.js` | 音频处理（ASR 链路用） |
| `lib/agent.js` | ReAct 循环核心，streamFn 可注入，CLI + Server 共用 |
| `lib/persona.js` | 人格/系统提示词唯一来源，读 confidant 六层 + 召回 |
| `lib/llm.js` | StepFun 流式客户端 + token 埋点 + describeLlmError |
| `lib/rhythm.js` | 节奏决策：say/listen/pause/focus（纯函数） |
| `lib/heart.js` | 心绪引擎（chat.js 内单例，落盘 heart-state.json） |
| `lib/harness/` | 工具注册表：knowledge / shell / browser |
| `lib/memory/index.js` | 三层记忆 + BM25 召回（基于 events，半衰期 14 天） |
| `data/confidant.json` | 六层身份（本质/天性/人格/情绪/时间/纪律/分寸）+ 模式映射 |

## 六、现状标注（2026-09-03 · 2026-09-12 对账）

- ~~**Loop B 未接线**~~ **已接线（V7.1，81d9ba6）**：lib/life-loop.js 心跳 1min
  （heart.decay + attention.decay）+ 巡检 30min 占位（V7.3 接 dream/Reflection），
  server.js 挂钟启动。dream 每日挂钟仍属 V7.3。
- **搜索回退链无超时**：web-search.js 各 provider 的 fetch 没有超时设置，
  wttr.in 限流时会静默跌进搜索链烧掉 ~10s（实测 2026-09-03）。
- **响应耗时拆解**（实测）：本地编排 <50ms；节奏停顿 200ms（设计值）；
  StepFun 首字 ~0.7-1.1s（system prompt ~2900 token）；带工具轮次的大头在
  工具执行（10s 级）。详见当日会话记录。
