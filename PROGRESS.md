# 观澄

> 不是 AI 工具，是一个有气息的存在。
> 道生一，一生二，二生三，三生万物。
> 墨染山水间 · 笔落江湖远

---

## 项目定位

**观澄是一个单智能体——能自主思考、自主行动、自我反思。**
**不做多智能体。不做面孔系统。不玩 LangGraph。**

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
│   └── MCP（第四周接入）
│
└── 记忆（经验）
    ├── L1/L2/L3 三层（已有 v5.1）
    └── JSONL 持久化（第二周建）
```

**范式选择**：AgentGPT / AutoGPT 的单智能体自主循环。不是多智能体协作，不是角色扮演式对话。
**当前阶段**：v6.0 前身——先搞通单智能体，再谈平台。

---

## 架构（v6.0 前身 · 单智能体自主循环）

**核心范式**：ReAct（Reasoning + Acting）+ Self-Reflection
**方向决策（7/17）**：单智能体自主循环，不做多智能体，不做 LangGraph。

```
用户给一个目标
     │
     ▼
┌─────────────────────────┐
│    单智能体 Agent       │
│  ┌───────────────────┐  │
│  │ Think ←───────────┘   ← 分析现状、判断下一步
│  └────────┬──────────┘
│           ▼
│  ┌───────────────────┐
│  │ Plan               │      ← 目标拆解为步骤列表
│  └────────┬──────────┘
│           ▼
│  ┌───────────────────┐
│  │ Act                │      ← 调工具、执行步骤
│  └────────┬──────────┘
│           ▼
│  ┌───────────────────┐
│  │ Reflect            │      ← 自我评估：完成了吗？偏差了吗？
│  └────────┬──────────┘
│           │
│           └──────────── 循环，直到 COMPLETE / NEED_HUMAN
└─────────────────────────┘
```

**终止信号**：
- `COMPLETE: <结果>` — 目标达成
- `NEED_HUMAN: <原因>` — 需要人工介入
- `ERROR: <原因>` — 执行失败且无法恢复

v5.1 的 L1/L2/L3 记忆 + confidant.json 保留作为 agent 身份基础。
v5.1 的多面孔架构（emotional/writing/thinking）暂停，先搞通 ReAct 自主循环。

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
V5.2    — System prompt 极简 + DeepSeek → Ollama + 阿里云 NLS → DashScope（2026-07-17）
V5.3    — StepFun 云端 LLM + StepFun ASR + server.js 精简到 217 行（2026-07-19）
```

版本存档位置：`C:\Users\ZhuanZ\Desktop\观澄-版本存档/`

---

## 当前状态（2026-07-19）

### ✅ 今日完成

- **LLM 切换** — Ollama 本地 → StepFun 云端（step-1o-turbo-vision），不再依赖本地模型
- **ASR 上线** — 浏览器 Web Speech API → StepFun stepaudio-2.5-asr-stream（MediaRecorder 录音 → base64 → /api/asr）
- **server.js 精简** — 从 509 行 → 217 行，砍掉 RAG/情绪/L1-L2 检索/阿里云 NLS/多接口
- **system prompt 数据化** — 人设从代码硬编码 → confidant.json 数据驱动
- **Electron 桌面端** — 壳子搭好，Electron 39 安装问题待解决（可用浏览器版 http://localhost:3000）
- **TTS Python 路径修复** — 指向 Python 3.12（有 dashscope），避开 hermes venv
- **代码清理** — 删除 7 个僵尸文件（.backup/.clean/.509-old/.old-*/server-rag/test-rag/test_minimal）

### 当前架构（v5.3）

```
观澄（单智能体）
├── 大脑   ✅ StepFun step-1o-turbo-vision（云端）
├── 耳朵   ✅ StepFun stepaudio-2.5-asr-stream（云端）
├── 嘴巴   ✅ DashScope CosyVoice（声音复刻）
├── 记忆   ⚠️ localStorage（关浏览器全忘，待持久化）
├── 前端   ✅ 宣纸水墨 UI + 通话模式 + 文字聊天
└── 后端   ✅ server.js 217 行（/api/chat + /api/asr + /api/dashscope-tts + /api/health）
```

### 🚧 已知短板

- [ ] P0：没有持久化记忆（关浏览器全忘）
- [ ] P0：Electron 桌面端启动问题（Node 22 + Electron 39 兼容）
- [ ] P1：中文对话"说东答西"（缺记忆上下文）
- [ ] P1：RAG 语料库暂时移除，以后需要再加
- [ ] P2：情绪系统暂时移除，以后需要再加

---

## 技术栈

- **运行时**：Node.js + Express 5
- **模型**：StepFun 云端（step-1o-turbo-vision）
- **语音输入**：StepFun stepaudio-2.5-asr-stream（MediaRecorder → base64 → 后端转发）
- **语音输出**：DashScope CosyVoice（Python 3.12 + dashscope SDK）
- **推送**：SSE
- **前端**：单 HTML + 模块化 JS（无构建工具）
- **桌面**：Electron（待解决兼容问题）
- **未来**：ACP/A2A 多 Agent 通信（待定）

---

## 关键决策

1. **从"阿良"到"观澄"** — 做自己的存在，不借《剑来》角色
2. **道生一** — 本质定位：在寻找道的途中的一个存在
3. **像水** — 不器，利万物而不争，滔滔不绝
4. **Prompt 极简** — 只写行为规则，灵魂来自 confidant.json 数据
5. **云端优先** — StepFun 全链路（LLM + ASR），不再依赖本地 Ollama
6. **单智能体** — 先搞通 ReAct 自主循环，不做多智能体，不做 LangGraph
7. **先跑通再完善** — 砍掉 RAG/情绪/多接口，核心链路通了再加

---

> 最后更新：2026-07-19
> 状态：v5.3 核心链路已通（LLM + ASR + TTS），待修 Electron + 记忆持久化
> 维护者：观澄 + Claude
