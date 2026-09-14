# 观澄 V7 · 三 Loop 架构与循环路线图（合一版）

> 一个大脑（StepFun），三个时钟（事件/时间/队列），一份血液（Runtime Context）。
> 多时钟不多 Agent——智能住在大脑里，代码只负责身体和代谢。
>
> **2026-09-12 三文档合一**：合并 v7-three-loops.md（09-04 规划稿）、
> v7-three-loop-architecture.md（09-05 合成定稿）、v7-loop-map.md（09-05 路线图），
> 并按代码实况对账（V7.1 已落地）。前身版本在 git 历史：`git log --follow -- docs/v7-loop-map.md`。

## 0. 一句话定位

对话永远轻快（A 不等任何人），后台自转（B 代谢 C 干活），一切联系走血液不走专线（Runtime Context 唯一状态源）。

三个 Loop 唯一的区别是"什么让它跳一下"：A 是消息，B 是钟，C 是队列里有活。

**词汇对照**（三套名字指同一批东西，读旧文档按此翻译）：

| 玄学名 | 工程名 | 运维名 |
|---|---|---|
| 心 | lib/heart.js | A 扰动 / B 衰减 |
| 魂 | lib/persona.js + confidant | A 组装 |
| 神聚 | lib/attention.js（V7.1）+ rhythm 回退 | A 注入【此刻重心】 |
| ——（无名） | lib/task-queue.js + lib/work-loop.js（V7.2） | Loop C |

> Loop C 在玄学命名体系里没有名字——旧设计没认真想过它，而它恰是「存在」与「工具」的分界线。

## 1. 总架构

```
┌────────────────────────────────────────────────────────────────┐
│                  Runtime Context（唯一状态源）                    │
│                                                                  │
│  Heart ❤        Attention ✦        Memory 📚       TaskQueue 📋  │
│  heart-state    attention-state    events.jsonl    task-queue    │
│  .json(内存单例) .json (V7.1)      +L1/L2/L3(已有)  .jsonl (V7.1) │
│                                          Project 🗂 (已有)         │
└──────┬───────────────┬──────────────────────┬───────────────────┘
       ↑↓               ↑↓                     ↑↓
┌──────────────┐ ┌──────────────┐      ┌──────────────┐
│ Loop A       │ │ Loop B       │      │ Loop C       │
│ 对话 · 事件   │ │ 生命 · 时钟   │      │ 工作 · 队列   │
│              │ │              │      │              │
│ 用户消息驱动  │ │ setInterval  │      │ 队列非空驱动  │
│              │ │              │      │              │
│ 耳VAD→心→节奏 │ │ 心跳1min:    │      │ 取任务        │
│ →神聚→路由    │ │  · heart衰减 │      │   ↓          │
│ →组装→思考    │ │  · attention │      │ Tool干活      │
│ →守门→落笔    │ │    半衰期漂移 │      │   ↓          │
│ →回甘         │ │ 巡检30min    │      │ 写回Memory    │
│              │ │ Dream每日1次 │      │              │
│ LLM: 对话本体 │ │ LLM: 零(仅梦) │      │ LLM: 按日限额 │
│              │ │              │      │ 一次一个+节流  │
│ ✅已存在      │ │ ✅V7.1已落   │      │ ⬜待建V7.2    │
│ (修通+提速)   │ │ (心跳在跑)   │      │ (雏形有·      │
│              │ │              │      │  消化器白纸)  │
└──────────────┘ └──────────────┘      └──────────────┘

  联系纪律：所有跨 Loop 通信只走 Context，零专线。
  谁都不叫醒 A —— B/C 把话放在 A 的必经之路上（Memory/Attention），
  下次你开口，观澄自然想起，而不是突然插嘴。
```

## 2. 状态源与写者（单写者纪律）

| 状态 | 载体 | 写者 | 读者 |
|---|---|---|---|
| Heart | 进程内存单例 → heart-state.json | 扰动归 A（对话）· 衰减归 B（时钟）——都调单例方法，**B 拿遥控器不摸日记本** | A 注入 prompt |
| Attention | attention-state.json（V7.1） | 校准归 A · 漂移（半衰期）归 B | A 注入【此刻重心】 |
| Memory | events.jsonl + L1/L2/L3 | A 对话留痕 · C 写结论 · B 反刍 | A Recall · B Reflection |
| TaskQueue | task-queue.jsonl（V7.1） | A/B 种任务 · **状态流转只归 C**；深度 100 只限制新任务 | C 取任务 · A 回看 |
| Project | project-state.json（已有） | A/C 更新 · B 巡检 | A 注入 prompt |

## 3. 联系矩阵（修正版：无例外）

| 方向 | 走什么 | 传什么 |
|---|---|---|
| A→C | TaskQueue | 慢活（"回头帮我研究 X"——**规则化触发**：显式词 + /task 指令，V7.1 不上 LLM） |
| C→A | Memory | 结论/失败原因，A 下轮 Recall 自然读到 |
| B→A | Attention | 此刻该惦记什么 |
| A→B | Memory | 对话留痕（B 的原料） |
| B→C | TaskQueue | dream 想到该办的事 |
| C→B | Memory | 干完的活，Reflection 反刍 |

~~A→C 控制信号（C 让路）~~ **已删**：铁律 1（A 永不等任何人）使"让路"无意义；
A 与 C 并发用工具时仅有**资源礼貌**（如 Playwright 实例互斥，V7.2 实现）。

## 4. 核心纠正：Router → Skill → Harness → Tool 不是流水线

```
错误画法：Router ──► Skill ──► Harness ──► Tool   （没有大脑，Skill 站错了队）

正确形状（代码实况）：

  Router        Skill
 （选路）      （教法）
   │             │          ┌──── 这两样是"赛前准备"，每轮对话只跑一次 ────┐
   ▼             ▼          │                                             │
   └──────► 【LLM Reason】◄─┘                                              │
                ║                                                           │
                ║ ReAct 子循环（每轮对话内部）                                │
                ▼                                                           │
           Harness ══► Tool                                                 │
          （调度+守门）  （干活）                                              │
                │                                                           │
                ▼                                                           │
         Observation ──► 回注上下文 ──► 再 Reason                            │
                                                                           │
   循环体只有 Reason ↔ (Harness→Tool → Observation)；                       │
   Router/Skill 在循环外，不参与迭代。──────────────────────────────────────┘
```

- **Router**：第一跳，零 token 意图分类 → 工具白名单 + MCP 意图挂载。选路。
- **Skill**：matchSkill 的产出是**注进 prompt 的方法论**——喂脑子不喂手，教科书不是扳手。
- **Harness**：马具/运动神经——注册表、schema、白名单、beforeToolCall 守门、execute 调度。
  它不是流水线上的一站，是贯穿每次调用的那条神经。
- **Tool**：browser / knowledge / shell / mcp__*——真正干活的手指。

## 5. 三个 Loop 的循环形状（一张图看全）

```
┌─────────────── Loop A · 对话（事件驱动）───────────────┐
│ 你说话                                                  │
│   ↓                                                    │
│ 耳VAD → 心 → 节奏 → 神聚/Attention → Router → Skill     │
│   ↓                                                    │
│ while (steps < 8)：  ← ReAct 子循环（钟点工停法）        │
│    Reason → [守门] → Tool → Observation → Reason …      │
│   ↓ （无工具调用 / 8步 / 重复3次）                       │
│ 落笔 SSE → 回甘（账本/记忆/会话/种任务）                 │
│                                                        │
│ 停法：数步数。聊天优先——不许陪聊变成查资料马拉松。        │
└────────────────────────────────────────────────────────┘

┌─────────────── Loop B · 生命（时钟驱动）───────────────┐
│ setInterval 1min：                                      │
│   heartbeat() ──► heart.decay() + attention.decay()     │
│                   （心回落一分，焦点淡一半）             │
│ setInterval 30min：巡检（V7.3 接 dream / Reflection）   │
│                                                        │
│ 无 while——它不是循环体，是节律。safeStep 保证            │
│ 任何一步坏了心跳照跳。零 LLM（dream 除外）。             │
└────────────────────────────────────────────────────────┘

┌─────────────── Loop C · 工作（队列驱动）V7.2 规划 ─────┐
│ while (队列有 pending 且未超日限额)：                    │
│   取任务 → 状态流转 running                             │
│     ↓                                                  │
│   一次完整 agent turn（复用 A 的全部器官：               │
│     Router 选路 + Skill 教法 + Harness 执行）           │
│     ↓                                                  │
│   结论/失败原因 写回 Memory → 状态流转 done/failed      │
│   ↓ 下一个任务（间隔节流）                              │
│                                                        │
│ 停法：Pi 式——没活才停。防烧钱三道防线：                  │
│   3次重试上限 · 日 LLM 限额 · 队列深度100。              │
│ 两种 while 按 Loop 分场合：A 钟点工（聊天），            │
│ C 包活师傅（任务）——"什么时候干什么事"的循环版。        │
└────────────────────────────────────────────────────────┘
```

## 6. 交叉点：三 Loop 只在 Context 相遇

```
        A 种任务 ──────────► TaskQueue ──────────► C 消化
        A 校准 ────────────► Attention ◄── B 漂移（半衰）
        A 扰动 ────────────► Heart     ◄── B 衰减
        A/C 写入 ──────────► Memory   ◄── B 反刍（V7.3）
   谁都不叫醒 A；C 的结论沉进 Memory，你下次开口它自然想起。
```

## 7. 异常闭环（C 失败三道防线）

```
急活（当场要答案）：A 同步 ReAct 干（现状），不进队列
慢活（回头再说）：  A → TaskQueue → C

C: 第1次失败→重试(换工具/换路子)
   第2次失败→隔日再试(B 可能种了新思路)
   第3次失败→标记 failed+原因，写回，不再自动试
   失败也是信息：不删除不丢失

B Reflection 定期巡看失败任务，三选一：
   换思路重新种 / 归档记教训 / 升级为"下次对话主动问人"

实现细节记账（V7.2）：服务重启时，队列中 running 状态复位为 pending，
防悬死任务。
```

## 8. 铁律（六条，含修正）

1. **A 永不等待任何人**——只读写 Context，B/C 死活不影响秒回
2. **单写者**——每份状态一个写者时钟，无锁；Heart 例外说明：扰动/衰减分字段归 A/B，同走内存单例
3. **append-only**——jsonl 只追加不改写历史
4. **B 零 LLM**（dream 每日 1 次除外），**C 按日限额**
5. **Eye/Voice 输入源就绪前不造 Perception**（VAD 已写入待真机验证，验证过才接）
6. **不搬目录**——V7.1~3 全在 lib/ 增量；runtime/ 收拢是 V7.4 机械搬家

## 9. Loop A 现状锚点（九步，2026-09-03~05 已修通）

```
耳   VAD 说完即收音（ear.js，待真机验证）
心   heart 单例 + 情绪信号唯一判读（state 账房只翻译）
节奏  rhythm say/listen/pause + 动态沉默阈值（心重多等/深夜放慢）
神聚  focus 每轮现判 → V7.1 后由 Attention 持续对象接管（rhythm 降级为回退）
路由  router 七意图 → 工具白名单 + MCP 意图挂载（封顶10个/轮）
组装  persona 六层 + 按意图瘦身（闲聊不背 project/flash/skill）
思考  agent.js ReAct + 守门/门控双钩子 + 首字前重试
落笔  SSE 分句出字（12字/逗号即出）
回甘  postRound：账本/质检/记忆/会话（llmFailed 豁免）
```

## 10. 分期施工（2026-09-12 对账版）

| 期 | 内容 | 状态 |
|---|---|---|
| 地基 | beforeToolCall/transformContext 钩子（`1bd5332`） | ✅ 2026-09-05 |
| 地基 | 情绪源统一，state 只消费 heart 信号（`a431a61`） | ✅ 2026-09-05 |
| **V7.1** | lib/attention.js + lib/life-loop.js（心跳1min + 巡检30min占位）+ server.js 挂钟 + chat.js 注入 + task-queue 读写 API + A 种任务规则化出口 | ✅ 2026-09-05（`81d9ba6`） |
| **V7.1.5** | 总装车间整理：P1 运行遥测（turn-metrics）+ warmUp 门修复（`4f77f7f`）；P2 记忆正确性（L2 全量排序 / mentionCount 解耦 / 停 l3-history 双写 / expiresAt）；P3 ContextBuilder 快/深两路 + persona 退回纯人格材料；P4 TurnService 抽取（编排迁 lib/turn-service.js，routes/chat.js 瘦成纯 SSE 适配层） | 🔧 进行中（2026-09-14，余 P5 模式策略） |
| **V7.2** | lib/work-loop.js：消化器 + 三道防线 + running 复位 + 工具互斥 + A 的种任务出口接线 | ⬜ V7.1.5 完成后 |
| V7.3 | dream 挂钟（复用 dreaming.dreamIfDue）+ B Reflection 消化失败任务 + 巡检实装 | ⬜ |
| V7.4 | 目录收拢 runtime/（机械搬家+全壳回归） | ⬜ |

## 11. V7.2 开工条件核对

| 前置 | 状态 | 说明 |
|---|---|---|
| 队列读写 API | ✅ V7.1 已落 | addTask/transition/recoverRunning/snapshot |
| A 的种任务出口 | ✅ 规则化（回头帮我/之后研究…） | `/api/task` 也可手动种 |
| 工具够用 | ✅ browser/knowledge/MCP | 队列首单"研究 StepFun caching"browser 可干 |
| agent turn 可复用 | ✅ | C 就是"无人值守地跑一次 A 的思考段" |
| ~~skill 树成熟~~ | ❌ 不需要 | 树在被用中长，不是开工前提 |
| **三道防线设计** | ⬜ V7.2 正事 | 重试/日限额/工具互斥——唯一真前置 |
| **满队列状态流转** | ✅ 2026-09-13 | 容量检查只在 `addTask`；`running → pending/done/failed` 仍可追加，避免满载死锁 |

---
*合一版定稿：2026-09-12；2026-09-13 补队列满载迁移约束。对账基准：feat/v7.1-life-loop @ 75f0f40（V7.1 已落地、V7.2 未动工）。*
