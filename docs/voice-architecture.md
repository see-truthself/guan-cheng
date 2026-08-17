# 观澄语音层架构重构方案（参照 Ackem）

> 状态：规划中。目标：把 `call-state.js`（1220 行、10 个职责、无接口、无法测试）拆成
> "编排器 + 7 个系统"的 ackem 式结构。**迁移期间不碰线上行为，每步可测。**

## 一、参照：Ackem 的组织原则

| Ackem 的做法 | 学到的原则 |
|--------------|------------|
| 神经系统（听/感知）、嘴系统（说/表达）、脑系统（编排）、心系统（情绪）、时间系统、数据层 | **按系统划分职责**，每个系统只回答一个问题 |
| `orchestrator.ts` 跑严格管线，每步一个模块 | **编排器决定、系统执行**，决策集中、执行分散 |
| `types.ts` / `ackemParams.ts` 常量单一来源 | **类型与常量集中**，不散落 |
| `tracer.ts` 单轮追踪 | **可调试性是第一公民** |
| 目录即模块地图（`src/main/` 下每个文件夹一个系统） | **目录结构自解释** |

## 二、目标结构：编排器 + 7 个系统

```
lib/voice/                      ← 纯逻辑（Node 可测，零浏览器依赖）
├── state-machine.js            ← 脑系统：状态机核心（已建，12 项单测）
├── queue.js                    ← 嘴系统：TTS 队列（已建，单测）
├── asr-filter.js               ← 神经系统：ASR 结果垃圾过滤（纯）
├── mood.js                     ← 心系统：情绪衰减与 TTS 参数映射（纯）
├── time.js                     ← 时间系统：时段/重逢间隔/计时策略（纯）
└── proactive.js                ← 主动系统：沉默判定/主动话术策略（纯）

public/js/voice/                ← 浏览器 adapter（副作用实现，薄）
├── neural.js                   ← 录音 + getUserMedia + VAD 打断 + 调 /api/asr
├── mouth.js                    ← 调 /api/dashscope-tts + Audio 播放 + 字幕
├── chat.js                     ← 调 /api/chat SSE + 句子切分
├── data.js                     ← localStorage 持久化（可注入 storage）
└── bind.js                     ← 唯一接触 DOM/事件的胶水：把 effects 分发给各系统

状态流（单向，无环）：
  事件(用户开口/录音结束/TTS播完...) → state.next() → { state, effects }
    → bind.js 把每个 effect 分发给对应系统执行
    → 系统完成后回传下一个事件
```

## 三、每个系统的接口（小接口，深实现）

| 系统 | 接口 | 职责 | 现在的代码 |
|------|------|------|-----------|
| 脑 state-machine | `createMachine().next({type}) → {state, effects}` | 决策：谁在听/想/说 | setCallState/startListening/hangup 的散落 if |
| 嘴 queue | `push(text) / start() / finish() / peek() / isDone / shouldContinue` | TTS 队列状态 | ttsQueue/ttsPlaying/playNextTTS |
| 神经 asr-filter | `filter(text) → text或''` | ASR 垃圾过滤 | sendToASR 里的 isGarbage |
| 心 mood | `decay(prev) → next` / `ttsParams(mood)` | 情绪衰减 + 语速音量 | decayMood/currentMood |
| 时间 time | `greetingTime()/reunionGap()` | 时段问候/重逢间隔 | getTimeContext/computeReunionGap |
| 主动 proactive | `shouldSpeak(ctx) → bool` | 沉默判定 | shouldProactivelySpeak |
| 浏览器 neural | `start()/stop()/onUtterance(cb)` | 录音/VAD/ASR | startVoiceRecording/armBargeIn/sendToASR |
| 浏览器 mouth | `play(text)/stop()/onEnded(cb)` | TTS 播放 | playDashScopeTTS/waitForTTSComplete |
| 浏览器 chat | `send(messages) → stream` | LLM 流式 | sendVoiceMessage/sendProactiveMessage |
| 浏览器 data | `load()/save()` | 持久化 | loadPersisted/saveMessages |
| 浏览器 bind | `wire(events)` | DOM/事件绑定 | 底部的事件监听 + 各 setCallState 调用点 |

**关键不变量（结构性杜绝历史 bug）：**
1. 状态只能由 `next()` 改变，`callState = x` 的裸赋值在代码里**不允许出现**
2. 每个 effect 恰好由一个系统实现（`IGNORED` 除外）
3. 系统之间不互相 import，只通过 bind 编排
4. 纯模块零浏览器全局（`document/MediaRecorder/Audio` 只出现在 public/js/voice/*）

## 四、迁移顺序（每步可测，不碰线上）

| 步 | 内容 | 验证 |
|----|------|------|
| 0 | ✅ `lib/voice/state-machine.js` 状态机核心（createMachine 工厂） | 12 项单测，已入 smoke |
| 1 | ✅ `lib/voice/queue.js` TTS 队列纯逻辑 | 单测已加（入队出队/打断清空） |
| 2 | 抽 `lib/voice/asr-filter.js`、`lib/voice/mood.js`、`lib/voice/time.js` | 单测：垃圾过滤/衰减/时段 |
| 3 | 建 `public/js/voice/bind.js`，把现有副作用函数**不改逻辑**搬进各 adapter | 烟测 + 实机语音回归 |
| 4 | bind 接管事件分发，`call-state.js` 降级为"启动 bind"的壳 | 烟测 + 实机回归 |
| 5 | 删除 `call-state.js` 里已被替代的散落逻辑，文件瘦身到只剩 UI 胶水 | 全量烟测 |

**风险控制**：第 3 步起每搬一个函数就实机打一通电话；第 5 步前 `call-state.js` 始终保持可运行，可随时回滚。

## 五、边界与未决

- 纯模块在 lib/、浏览器在 public/js/，**web 无法直接 require lib/**——第 3 步接线时需决定：
  a) 加一个 express 路由把 lib/voice/* 以 JS 形式吐给前端；或 b) 纯模块改放 public/js/voice/ 用 UMD-lite（Node 可 require、浏览器可 <script>）。
  倾向 b（前端代码归前端目录），届时把 lib/voice/state-machine.js 一并迁入并保留别名。
- 摄像头感知（cameraSense）与墨迹 Canvas 是独立于通话的状态展示，可不进语音层，归 UI 层。
- 情绪（mood）目前只有 TTS 参数用途，未来若做情绪引擎，heart 系统是它的挂载点（参照 ackem 心系统）。

## 六、与大赛提交的关系

本次提交（今晚）**不受影响**：本方案不触碰 `call-state.js`，新增纯模块与文档都是增量。提交后按第 1 步起逐步迁移。
