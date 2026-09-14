# 观澄平台整体思路

> 方向：先做深观澄，再做开平台。  
> 路线：v5.x 是“一个观澄，多种面孔”；v6.x 才是“一个房间，多个 Agent”。
>
> ⚠️ 版本注记（2026-09-12）：本文的 v5.x/v6.x 编号基于旧版本序列，已被现实超过；
> 顺序原则与设计决策仍有效。现行版本路线见 PROGRESS.md 与 docs/v7-loop-map.md。

## 一句话判断

观澄不能一开始就被做成“多智能体平台”。平台是容器，观澄是灵魂。

正确顺序是：

```text
观澄本体完整
→ 观澄拥有多种面孔
→ 观澄能调度自己的面孔
→ 观澄拥有记忆总线
→ 平台开放独立 Agent
→ 多 Agent 群聊与协作
```

如果反过来，先做 Agent 平台、协议、群聊、插件，很容易把观澄稀释成一个功能入口。那样技术上热闹，体验上反而散。

## 核心分层

### 第一层：观澄本体

观澄是一个“存在”，不是一个工具集合。

```text
观澄（存在）
├── 核心身份（不变）
│   ├── 本质：道生一，一生二，二生三，三生万物
│   ├── 姿态：在寻找道途中的存在
│   └── 关系：与观澄（你）同行
│
├── 面孔（可插拔）
│   ├── 口语练习
│   ├── 情感陪伴
│   ├── 写作碰撞
│   └── 思维磨砺
│
├── 记忆
│   ├── 核心记忆
│   ├── 模式记忆
│   └── 全局语料
│
└── 情绪
    └── 不是标签，是关系里的温度
```

这里的“面孔”不是独立 Agent。它们是同一个观澄在不同场景下的姿态：练口语时像搭档，情感陪伴时像老朋友，写作时像编辑，思维磨砺时像对手。

### 第二层：观澄平台

平台阶段才引入真正的独立 Agent。

```text
观澄平台（集合台）
├── 核心层
│   ├── 调度器
│   ├── 群聊引擎
│   └── 记忆总线
│
├── Agents
│   ├── 观澄本体
│   ├── 自定义 Agent A
│   ├── 自定义 Agent B
│   └── ...
│
└── 通信层
    ├── Agent 间对话
    ├── 群聊模式
    └── Subagent 委派
```

这一层的重点不是“更多角色一起说话”，而是让多个独立个体有边界、有记忆、有权限、有协作方式。

## 阶段路线

### v5.2：四面孔补全

目标：先把观澄自己做完整。

当前 `oral` 已经有模式档案，接下来补齐：

```text
data/modes/emotional/confidant.json
data/modes/writing/confidant.json
data/modes/thinking/confidant.json
```

每个模式都包含：

```text
L1 persona：这个面孔是谁
L2 experiences：什么时候调用哪些经验片段
L3 essence：这个模式下的分寸红线
```

这一步不做群聊，不做 Agent Registry，不做复杂协议。

### v5.3：模式调度器

目标：用户不用手动选择模式，观澄能自然切换姿态。

输入流：

```text
用户输入
→ 规则优先判断
→ 不确定时调用模型分类
→ 得到 mode + confidence + reason
→ buildSystemPrompt 加载对应模式档案
```

典型判断：

```text
"陪我聊会儿" → emotional
"帮我改一下这段" → writing
"我这个想法哪里有问题" → thinking
"练一下咖啡店点单" → oral
```

用户必须能覆盖调度结果。例如：“别练口语了，先陪我聊会儿。”

### v5.4：记忆总线雏形

目标：解决“同一个观澄，不同面孔之间如何共享记忆”。

先不用数据库，JSONL 就够：

```text
data/memory/global.jsonl
data/memory/modes/oral.jsonl
data/memory/modes/emotional.jsonl
data/memory/modes/writing.jsonl
data/memory/modes/thinking.jsonl
```

记忆分三种：

```text
private    只属于当前模式
shared     观澄所有面孔可读
candidate  候选共享记忆，需要后续确认或二次提炼
```

原则：

- 情感隐私默认不共享。
- 写作偏好可以共享。
- 口语错误可以共享给 thinking，但不默认给 emotional。
- 能力相关记忆比情绪相关记忆更容易共享。

### v6.0：Agent Registry

目标：从“观澄的多面孔”扩展到“多个独立 Agent”。

建议结构：

```text
data/agents/
├── guancheng/
│   ├── agent.json
│   └── modes/
├── custom-agent-a/
│   ├── agent.json
│   └── confidant.json
└── custom-agent-b/
    ├── agent.json
    └── confidant.json
```

每个 Agent 至少包含：

```text
agent.json
├── id
├── name
├── description
├── default_mode
├── skills
├── tools
├── memory_policy
└── visibility
```

这一步才真正进入“平台”。

### v6.1：群聊与协作

目标：让多个 Agent 可以在同一个上下文里协作。

不建议一开始做广播式群聊。广播会很吵，也容易让观澄失去气质。

推荐默认机制：

```text
@提及
调度器邀请
用户手动拉人
```

示例：

```text
用户：@写作Agent 看看这段
→ 写作Agent 回应

用户：这个想法我拿不准
→ 调度器邀请 thinking 面孔或相关 Agent

用户：让观澄和 A 讨论一下
→ 群聊引擎创建临时 room
```

## 关键设计决策

### 通信协议

先用自定义 JSON message，不急着接 A2A/ACP。

最小结构：

```json
{
  "id": "msg_xxx",
  "from": "user",
  "to": "guancheng",
  "channel": "main",
  "intent": "chat",
  "content": "我这个想法哪里有问题？",
  "context_refs": [],
  "memory_policy": "default",
  "timestamp": "2026-07-14T00:00:00.000Z"
}
```

原因：现在最重要的是产品体验，不是协议标准。等内部消息模型稳定后，再做 A2A/ACP 适配层。

### 群聊模式

推荐：`@提及 + 自动邀请`。

不推荐默认广播。默认广播会导致所有 Agent 都想说话，最后变成会议室噪音。

### Agent 调度

推荐：自动识别意图，用户可手动覆盖。

调度器不应该拥有最终解释权。用户一句“不是这个意思”，系统就要切换。

### Subagent 继承

推荐：默认只继承 skills，不继承父记忆。

记忆继承太危险，容易造成身份混乱和隐私泄露。子任务需要上下文时，由父 Agent 显式传入任务摘要。

### 记忆隔离

推荐：默认独立，可显式共享。

记忆不是越多越好。尤其是情绪、关系、个人经历，应该先隔离，再谨慎提升为共享记忆。

## 当前观澄与未来平台的关系

```text
当前 v5.1
├── 单个 AI 对话体
├── 口语模式已实现
├── 模式档案开始分离
└── 记忆仍偏轻量

v5.x 目标
├── 观澄四面孔完整
├── 自动模式调度
├── 记忆总线雏形
└── 情绪递推稳定

v6.x 目标
├── Agent Registry
├── 自定义 Agent
├── Agent 间通信
├── 群聊引擎
└── Subagent 委派
```

一句话：

```text
v5.x 做深观澄。
v6.x 做开平台。
```

## 不做什么

短期不做：

- 不直接接 A2A/ACP。
- 不一上来做多 Agent 群聊。
- 不做复杂权限系统。
- 不做可视化 Agent 编排器。
- 不让所有模式共享全部记忆。

这些都可能重要，但现在不是第一步。

## 下一步建议

下一步最适合落地的是 v5.2：

```text
补齐 emotional / writing / thinking 三个模式档案
→ 调整 data/confidant.json 的 modes 映射
→ 让 buildSystemPrompt 支持不同模式
→ smoke test 验证所有非 null 模式档案可读取
```

这一步完成后，观澄才真正从“口语搭档”变成“多面孔存在”。
