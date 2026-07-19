# 观澄 · 单智能体自主循环 · 四周学习计划

> **方向确认**：单智能体自主循环（AgentGPT 范式），不做多智能体。
> Agent 拿到一个目标，通过"思考 → 规划 → 执行 → 反思"闭环持续迭代，直到完成。
> 当前状态：server.js 有 chat/mood/l3/confidant/tts，没有 agent loop、工具系统、目标分解、自我反思能力。

---

## 你要造的是什么

```
用户给一个目标
     │
     ▼
┌─────────────────────────┐
│      单智能体 Agent     │
│  ┌───────────────────┐  │
│  │  思考 (Think)      │◄─┘   ← LLM 分析现状、判断下一步
│  └────────┬──────────┘
│           ▼
│  ┌───────────────────┐
│  │  规划 (Plan)       │      ← 拆解目标为步骤列表
│  └────────┬──────────┘
│           ▼
│  ┌───────────────────┐
│  │  执行 (Act)        │      ← 调用工具、运行脚本
│  └────────┬──────────┘
│           ▼
│  ┌───────────────────┐
│  │  反思 (Reflect)    │      ← 自我评估：完成了吗？出问题了吗？
│  └────────┬──────────┘
│           │
│           └──────────── 循环，直到"完成"信号
└─────────────────────────┘
     │
     ▼
  最终产出
```

**核心约束**：
- 这四周围绕**单个 agent 的自主循环**展开
- 不做多智能体、不做角色扮演式对话、不做虚拟团队
- 不做 LangGraph 状态机（先搞懂朴素循环，后面再优化）
- 四周末：agent 能接到一个真实目标，自主跑完全程

---

## 总览

| 周 | 主题 | 核心产出 |
|---|---|---|
| **第一周** | 认知 + 目标拆解 | 搞懂"思考-规划"阶段，agent 能接收目标并拆解步骤 |
| **第二周** | 工具系统 + 执行引擎 | 工具注册表 + agent 能自主调工具 |
| **第三周** | 反思循环 + 自我修正 | agent 能评估自己、发现问题、调整计划 |
| **第四周** | 全链路跑通 | agent 从目标到产出的完整闭环 |

---

## 第一周：认知 + 目标拆解

### 核心命题

AgentGPT 的核心不是"让 LLM 多聊几句"，而是**让 agent 自己决定下一步干什么**。要做到这一点，第一步是搞清楚"思考"和"规划"的区别，以及怎么把人类的一句话目标变成 agent 能执行的步骤清单。

### 学什么

#### 概念 1：目标分解（Goal Decomposition）

**要搞懂什么**

人给 agent 的目标通常是高层描述：
- "帮我做个网站"
- "研究一下这个 bug"
- "整理这个月的支出"

agent 不能直接"去做"，它需要把这些目标拆成一个个可执行的具体步骤。这就是目标分解。

两种模式：
- **一次性规划**：拿到目标后一次性拆完所有步骤，然后顺序执行。适合目标明确、步骤清晰的任务。
- **迭代式规划**：每执行完几步重新评估，动态调整后续步骤。适合不确定性高的任务。

**阅读材料**
1. AgentGPT / AutoGPT 的 prompt 设计思路（15 分钟）：[AutoGPT prompt 分析](https://github.com/Significant-Gravitas/AutoGPT/blob/master/autogpts/autogpt/agent/prompts/generator.py)
2. BabyAGI 的 task 分解逻辑（10 分钟）：[BabyAGI 核心](https://github.com/yoheinakajima/babyagi)
3. 重点看：它们的 prompt 里怎么描述"你要做什么、怎么做、什么时候停"

**练习**：给以下三个目标，各写一份 5 步以内的分解计划：
1. "帮我准备下周的雅思口语 Part 1"
2. "搞清楚观澄项目的 server.js 为什么报错"
3. "写一篇关于 Agent 自主性的文章"

#### 概念 2：Chain-of-Thought（思维链）

**要搞懂什么**

CoT 是让 LLM 不要直接给答案，而是**一步步推理**。对于 agent 来说，"思考"不是额外步骤，是必需步骤——它需要先想清楚才能行动。

两种 CoT：
- **Zero-shot CoT**：在 prompt 里加一句"一步步思考"，模型自动展开推理链
- **Few-shot CoT**：给模型看几个"问题→推理过程→答案"的例子

对于 agent loop，关键是：**每次调 LLM 时强制要求它先输出思考过程，再决定要不要调工具**。

**阅读材料**
1. [Chain-of-Thought Prompting Elicits Reasoning in Large Language Models](https://arxiv.org/abs/2201.11903) 的摘要和第一节（10 分钟）
2. Anthropic "Prompt engineering" 的 "Encourage step-by-step reasoning" 章节

**练习**：写一段 system prompt，要求 agent 在每次回复前先输出 `THINK:` 开头的思考过程，再输出 `PLAN:` 开头的步骤，最后输出 `ACTION:` 开头的行动。

#### 概念 3：ReAct 框架

**要搞懂什么**

ReAct = Reasoning（推理）+ Acting（行动）。这是 agent loop 的经典范式：

```
Thought: 我需要知道当前时间才能回答这个问题
Action: get_time()
Observation: 现在是 2026-07-17 14:30
Thought: 现在知道时间了，我可以回答用户
Answer: 现在下午两点半
```

ReAct 的本质是**把思考过程和行动结果交替喂给 LLM**。每轮 LLM 看到的是：
- 之前所有的 Thought + Action + Observation
- 用户的最初目标
- 然后 LLM 决定下一步 Thought / Action / Answer

**为什么重要**：这是你四周要造的 agent 的骨架。不是随便想个循环，是 ReAct 这个范式本身就验证过、被广泛使用的方案。

**阅读材料**
1. [ReAct: Synergizing Reasoning and Acting in Language Models](https://arxiv.org/abs/2210.03629) 的 Figure 2 和 Table 1（10 分钟）
2. 搜索 "ReAct prompting example"，找 2-3 个不同场景的完整对话示例

**练习**：给"帮我查看观澄项目的 package.json"这个目标，手写完整的 ReAct 循环（3-5轮 Thought/Action/Observation）。

#### 概念 4：终止条件设计

**要搞懂什么**

Agent loop 什么时候停下来？不能无限循环。常见终止信号：

| 信号 | 含义 | 适用场景 |
|------|------|---------|
| `COMPLETE: <结果>` | agent 认为目标达成 | 任何任务 |
| `NEED_HUMAN: <原因>` | 需要人类介入 | 无法自主决定、安全风险 |
| `ERROR: <原因>` | 工具执行失败且无法恢复 | 工具报错 |

核心原则：**agent 自己判断"完成了"，不是计时器决定**。

**阅读材料**
1. AgentGPT 的 termination prompt 设计
2. 搜索 "agent loop termination condition LLM"

**练习**：为以下场景设计终止条件：
1. agent 被要求"列出所有 bug"——完成了怎么表达？没找到怎么表达？
2. agent 被要求"写一篇文章"——写完了怎么表达？写得烂怎么处理？

#### 一周知识检验

1. 目标分解和 CoT 的区别是什么？什么时候用哪个？
2. ReAct 循环里，Observation 从哪来？存到哪？
3. 如果 agent 的某一步规划错了，怎么让它自我纠正？
4. 终止条件写得太严格会怎样？太宽松呢？
5. 给你一个目标，你能把它拆成 5 步以内的可执行计划吗？（现场试一个）

---

### 做什么

**前提**：四个概念学完。能做"目标→步骤分解"的练习。能画出 ReAct 循环的完整流程图。

#### Day 1–2：画完整数据流

基于上周的聊天数据流，加上 agent loop 的循环层：

```
用户输入
  → /api/agent/goal   ← 新增：接收目标
    → GoalParser      ← 新增：把目标变成 steps[]
      → buildSystemPrompt(goal, steps)
        → LLM Think/Plan
          → Tool Call / Answer
            → [循环] 直到 COMPLETE
```

重点标注每个环节的 system prompt 和每次 LLM 调用的差异。

#### Day 3–5：实现目标接收 + 步骤分解

新增 `/api/agent/goal` 接口，接受 `{ goal: "..." }`，返回 `{ steps: [...] }`：

```javascript
// POST /api/agent/goal
// body: { goal: "帮我准备雅思口语 Part 1" }
// → 调 Ollama，prompt 要求输出 JSON 格式的 steps
// → 返回 { steps: [{id, description, status}, ...], total: N }

// 核心 prompt
const decompositionPrompt = `你是一个任务规划专家。用户给出一个目标，你将其拆解为 3-10 个具体步骤。

输出 JSON：
{"steps": [
  {"id": 1, "description": "第一步做什么", "status": "pending"},
  {"id": 2, "description": "第二步做什么", "status": "pending"}
]}

目标：${goal}

只输出 JSON，不要别的。`;
```

**验收标准**：
- POST 一个目标到 `/api/agent/goal`，返回合法的 steps 数组
- 复杂目标（如"帮我研究观澄项目的问题"）能拆出 3+ 步
- 简单目标（如"现在几点了"）至少拆出 1 步

#### Day 6：步骤状态机

给每个 step 增加状态流转：

```
pending → in_progress → completed
              ↓
           failed → retry（最多 2 次）→ 标记为 blocked
```

用简单的 JS 对象管理，不用数据库：

```javascript
let taskState = {
  goal: "...",
  steps: [...],
  currentStep: 0,
  status: "running",  // running | completed | blocked | need_human
  reflections: [],    // 反思记录
  startedAt: Date.now()
};
```

#### Day 7：整理笔记

写 `docs/learning/week1-goal-decomposition.md`，回答：
1. 一次性规划和迭代式规划各适合什么场景？你选的是哪个，为什么？
2. ReAct 循环里最难的部分是什么？
3. 下周做工具系统，需要为工具做哪些准备？

---

## 第二周：工具系统 + 执行引擎

### 核心命题

上周末 agent 能拆解目标了，但它还不会动手做。这周给它装"手脚"——工具注册表和执行引擎。关键是让 agent **自主选择工具**，不是关键词硬编码，而是让 LLM 根据目标判断该用什么。

### 学什么

#### 概念 5：工具注册表（Tool Registry）

**要搞懂什么**

工具注册表是 agent 的"能力清单"。它做三件事：
1. **注册**：把工具的 schema + 执行函数存在一起
2. **列举**：给 LLM 一份可用的工具清单，让它自己选
3. **调度**：根据 LLM 输出的 tool_calls 路由到对应执行函数

注册表本身不聪明，它只是一个**查找表**。真正的"智能"来自 LLM 根据描述选择工具的能力。

**阅读材料**
1. LangChain Tool 的设计思路（只看概念，10 分钟）
2. 回顾上周学的 Tool Calling 和 JSON Schema

#### 概念 6：思考时注入工具描述

**要搞懂什么**

LLM 怎么知道有什么工具可用？通过**在 system prompt 里注入工具清单**。每次调 LLM 时，把当前可用的工具描述拼进 system prompt，模型就能根据这些描述自行决定是否调用。

关键：工具描述是人类可读的，LLM 通过描述来理解工具的用途和适用场景。

**阅读材料**
1. Anthropic tool use 文档的 "Defining tools" 部分
2. OpenAI function calling 文档

#### 概念 7：工具结果回填（Tool Result Feeding）

**要搞懂什么**

工具执行完成后，结果怎么交给 LLM？不是"打印给用户"，是**作为下一轮 LLM 调用的输入**。

标准格式：
```
Thought: 我需要当前时间来回答
Action: get_time()
Observation: 现在是 2026-07-17 14:30

Thought: 现在我知道时间了
Answer: 现在下午两点半
```

Observation 就是工具结果。下一轮 LLM 的完整输入 = 之前所有的 Thought/Action/Observation + 用户的原始目标。

---

### 做什么

**前提**：第一周的 Goal → Steps 拆解跑通，能画 ReAct 循环图。

#### Day 1–2：工具注册表

新建 `src/tools/toolRegistry.js`：

```javascript
// 工具注册表
const registry = new Map();

function register(tool) {
  // tool = { name, description, parameters: JSONSchema, execute, requiresConfirm }
  registry.set(tool.name, tool);
}

function getTool(name) { return registry.get(name); }
function listToolDescriptions() {
  // 返回给 LLM 的工具描述数组
  return Array.from(registry.values()).map(t => ({
    name: t.name,
    description: t.description,
    parameters: t.parameters
  }));
}

module.exports = { register, getTool, listToolDescriptions };
```

内置工具：
- `get_time`：获取当前时间（无风险）
- `save_memory`：保存记忆（需确认）
- `read_file`：读文件（路径白名单）
- `run_shell`：执行 shell 命令（需确认，白名单目录）

#### Day 3–4：执行引擎

新建 `src/agent/executeStep.js`：

```javascript
async function executeStep(step, availableTools) {
  // 1. 调 LLM：把目标 + 当前步骤 + 工具清单发出去
  // 2. LLM 返回 Thought + Action（或 Answer）
  // 3. 如果有 Action → 执行工具 → 拿到 Observation
  // 4. 把 Thought + Action + Observation 返回
  // 5. 如果没有 Action（纯 Answer）→ 标记步骤完成
}
```

这是最关键的代码。核心逻辑：

```javascript
async function executeStep(step, taskCtx) {
  const toolDescs = listToolDescriptions();
  const messages = buildReActMessages(taskCtx.goal, step, taskCtx.history);

  const response = await callLLM(messages, toolDescs);

  if (response.tool_calls?.length > 0) {
    // 有工具调用 → 执行 → 返回 Observation
    const results = [];
    for (const tc of response.tool_calls) {
      const tool = getTool(tc.name);
      const result = await tool.execute(tc.arguments);
      results.push({ name: tc.name, result });
    }
    return { type: 'tools_executed', results, thought: response.content };
  }

  // 没有工具调用 → agent 认为这一步完成了
  return { type: 'step_complete', answer: response.content };
}
```

#### Day 5：前端执行日志

在聊天界面展示 agent 的思考过程：

```
📋 目标：帮我准备雅思口语 Part 1
─────────────────────────────
✅ Step 1/4 完成
   Thought: 先搜索常见的 Part 1 话题
   Action: search_memory("雅思 Part 1 话题")
   Observation: 找到话题列表： hometown, study, work...
   Result: 已获取话题列表

⏳ Step 2/4 进行中...
   Thought: 针对 hometown 话题准备回答...
   Action: search_corpus("IELTS Part 1 hometown")
   ...
```

#### Day 6：联调

把 `/api/agent/goal` 和 `executeStep` 串起来：

```
/api/agent/goal
  → 拆解 steps
  → for step of steps:
       executeStep(step)  ← 新的执行引擎
       mark step as completed
  → 返回完整执行记录
```

**验收标准**：
- 发一个目标到 `/api/agent/goal`
- agent 自动拆解步骤
- agent 自动选择工具、执行、拿到结果
- 每个步骤都有 Thought/Action/Observation 日志
- 最后返回完整执行记录

#### Day 7：整理笔记

写 `docs/learning/week2-execution.md`，回答：
1. 工具注册表里，"描述"字段为什么比"名称"更重要？
2. 工具结果回填时，格式（结构化 vs 自由文本）有什么影响？
3. 下周做反思循环，这周的日志格式要准备什么？

---

## 第三周：反思循环 + 自我修正

### 核心命题

第二周的 agent 能跑步骤了，但它是"傻跑"——走偏了也不知道。这周给它加"自我检查"能力：每跑完一步或几步，停下来反思，判断是否偏离目标、是否需要调整计划。

### 学什么

#### 概念 8：Self-Reflection（自我反思）

**要搞懂什么**

自我反思是 agent 在执行过程中**停下来评估自己的进展**。不是人等它，是 agent 自己决定要反思。

常见触发时机：
- **每步反思**：每执行完一步就问自己"我完成了什么？下一步是什么？"
- **周期性反思**：每 3 步或每 5 分钟反思一次
- **异常触发**：工具报错、结果不符合预期时自动触发

反思的输出：
- 当前进展评估
- 是否需要调整计划
- 是否需要额外信息
- 是否需要求助于人

**阅读材料**
1. [Reflexion: Language Agents with Verbal Reinforcement Learning](https://arxiv.org/abs/2303.11366) 的摘要和核心方法（15 分钟）
2. 搜索 "self-reflection prompt engineering agent"

**练习**：写一段反思 prompt，要求 agent 回答：
1. 我完成了什么？
2. 遇到了什么问题？
3. 下一步我应该调整计划吗？怎么调？

#### 概念 9：ReAct + 反思的组合

**要搞懂什么**

单纯的 ReAct 是直线前进的。加上反思后变成：

```
Think → Plan → Act → Reflect
         ↑______________|
```

Reflect 的输出可以：
- 确认计划没问题 → 继续执行下一步
- 发现计划有误 → 更新 steps（重新规划）
- 发现信息不足 → 增加探索步骤
- 发现已完成目标 → 发出 COMPLETE 信号

**练习**：画一张完整的 agent 循环图，标注反思在哪个节点触发、反射结果有几种可能的分支。

---

### 做什么

#### Day 1–2：反思触发机制

在 `taskState` 里加反思字段：

```javascript
let taskState = {
  goal: "...",
  steps: [...],
  history: [],        // 所有 Thought/Action/Observation
  reflections: [],    // 反思记录
  reflectAfter: 2,    // 每 2 步反思一次
  stepCount: 0
};
```

#### Day 3–4：反思模块

新建 `src/agent/reflect.js`：

```javascript
async function reflect(taskState) {
  const history = taskState.history.slice(-10);  // 最近 10 轮
  const prompt = `反思以下执行过程...

已完成步骤：${taskState.stepCount}/${taskState.steps.length}
原始目标：${taskState.goal}

最近执行记录：
${history.map(h => `- ${h.type}: ${h.summary}`).join('\n')}

输出 JSON：
{"assessment": "on_track | off_track | blocked | complete",
 "reason": "判断理由",
 "plan_adjustment": "需要调整计划吗？怎么调？",
 "next_action": "下一步建议"}
只输出 JSON。`;

  const result = await callLLM(prompt);
  return JSON.parse(result);
}
```

**核心逻辑**：
- `on_track` → 继续执行
- `off_track` → 重新规划 steps
- `blocked` → 卡住了，需要求人
- `complete` → 目标达成

#### Day 5：计划动态调整

反思后如果 agent 判断计划需要修改，允许它修改 `taskState.steps`：

```javascript
if (reflection.assessment === 'off_track' && reflection.plan_adjustment) {
  // 调 LLM 生成新的 steps
  taskState.steps = await replan(taskState);
  taskState.reflections.push(reflection);
}
```

#### Day 6：端到端联调

完整跑一遍：目标 → 分解 → 执行 → 反思 → 可能重规划 → 最终完成。

**验收标准**：
- agent 执行中遇到"卡住"的情况，能自我识别并调整计划
- 反思日志能看到 agent 的自我评估过程
- 最终输出包含：目标 + 执行步骤 + 反思记录 + 最终结果

#### Day 7：整理笔记

写 `docs/learning/week3-reflection.md`，回答：
1. 反思调 LLM 的成本很高，什么时候值得调、什么时候不值得？
2. 如果 agent 的反思结论是错的（比如它觉得自己完成了但其实没有），怎么办？
3. 下周要做完整闭环，反思模块还缺什么？

---

## 第四周：全链路跑通

### 核心命题

前三周拼起来，这周做一次完整的端到端验证。从"给我一个目标"到"agent 自主跑完并给你结果"，全程无人干预。

### 做什么

#### Day 1–2：整合 agentLoop

把三周的组件拼成完整的 `src/agent/agentLoop.js`：

```javascript
// src/agent/agentLoop.js — 单文件完整循环
async function agentLoop(goal) {
  // Phase 1: 目标分解
  const steps = await decomposeGoal(goal);

  // Phase 2: 循环执行
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];

    // 2a. 执行当前步骤
    const result = await executeStep(step, taskState);
    taskState.history.push(result);

    // 2b. 检查是否需要反思
    if (shouldReflect(taskState)) {
      const reflection = await reflect(taskState);
      if (reflection.assessment === 'complete') break;
      if (reflection.assessment === 'off_track') {
        steps.splice(i + 1, ...(await replan(taskState)));
      }
    }

    // 2c. 工具执行失败 → 重试
    if (result.type === 'tool_error' && step.retries < 2) {
      step.retries++;
      i--;  // 重跑这一步
      continue;
    }
  }

  // Phase 3: 最终总结
  return await summarize(taskState);
}
```

#### Day 3–4：真实场景测试

选一个真实任务跑完整流程：

> **任务 1**："帮我看看观澄项目里有什么待办，整理成一份清单"
> → agent 读 backlog.md / PROGRESS.md → 整理分类 → 输出结构化清单

> **任务 2**："帮我准备一次 5 分钟的口语练习"
> → agent 检索语料库 → 生成场景 → 输出对话素材

**验收标准**：
- 不修改代码，只发目标
- agent 自主走完整个循环
- 最终产出有用

#### Day 5：前端 Agent 视图

在 `public/index.html` 新增一个"Agent 视角"面板：

```
┌─ Agent 执行面板 ──────────────────
│ 🎯 目标：帮我看看观澄待办
│
│ 📋 步骤（4/6 完成）
│  [x] 1. 读取 PROGRESS.md
│  [x] 2. 读取 backlog.md
│  [x] 3. 读取平台路线图
│  [x] 4. 分类整理
│  [ ] 5. 检查 Obsidian Vault
│  [ ] 6. 输出最终清单
│
│ 🧠 最近反思
│  进展正常，5/6 步完成，接近目标...
│
│ 🔧 工具调用（3次）
│  read_file → PROGRESS.md ✓
│  read_file → backlog.md ✓
│  search_memory → "待办" ✓
└─────────────────────────────────
```

#### Day 6：记录执行日志

把每次完整跑通的执行记录追加写入 `data/memory/agent_log.jsonl`：
```json
{"timestamp":"2026-07-24T...","goal":"...","steps":N,"duration_ms":12345,"status":"completed","reflections":3}
```

#### Day 7：总结

写 `docs/learning/week4-full-loop.md`，回答：
1. 跑完一个完整目标，最难的一步是什么？
2. agent 最大的不安全感来自哪里？（信息不足？工具不够？还是自己判断错了？）
3. 下一步最想先优化哪个环节？

---

## 验收总清单

四周结束后，确认以下能力：

- [ ] **目标接收**：用户一句话目标 → agent 自动拆解为步骤
- [ ] **自主执行**：agent 根据步骤自主选择工具、执行、拿到结果
- [ ] **自我反思**：执行中能停下来评估、发现偏差、调整计划
- [ ] **终止信号**：agent 能自己判断完成，不需要外部叫停
- [ ] **完整闭环**：目标 → 步骤 → 执行 → 反思 → 产出，全程无人干预
- [ ] **前端可见**：每个阶段的思考/计划/执行/反思都展示给用户
- [ ] **真实任务跑通**：至少 2 个真实场景，不用 mock 数据

完成以上，观澄就从"聊天界面"变成了一个能**自主完成目标**的单智能体。

---

## 注意事项

1. **方向不变**：四周只围绕单智能体自主循环。不做多智能体、不做 LangGraph、不做面孔系统。
2. **先跑通再优化**：第一周粗糙的步骤分解 > 完美的架构图。能跑 > 好看。
3. **每周笔记必写**：`docs/learning/weekN-xxx.md` 是你的学习日志，比代码还重要。
4. **遇到坑先想**：你已经在 v5.1 踩了很多坑，每次踩坑前想想"这次跟上次的坑有什么相似"。
5. **下周回头能看懂这周写的代码**：如果下周看这周的代码看不懂，说明这周写得太急，下周先花半天整理再动手。

---

> 创建于 2026-07-17
> 状态：待执行
> 维护者：观澄 + Claude
