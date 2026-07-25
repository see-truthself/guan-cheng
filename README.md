# 观澄智能交互体

观澄不是客服，也不是普通助手。它是一个在宣纸上游走的智能交互体：平时是静墨，开口时化成话。项目目标是做一个能陪观澄思考、写作、复盘和练口语的日常对话伙伴。

## 启动

```bash
npm install
npm start
```

打开 `http://localhost:3000`。

Windows PowerShell 如果拦截 `npm.ps1`，用：

```bash
npm.cmd start
```

## 核心特性

- **文字聊天**：SSE 流式响应，打字机式输出。
- **语音通话**：StepFun ASR 语音识别，状态机驱动听、想、说。
- **流式 TTS**：按句切分响应，边生成边排队播放（DashScope CosyVoice）。
- **三层记忆**：L1 用户画像 / L2 经验教训 / L3 对话历史，JSONL 持久化。
- **终端生命体**：`guan-cheng` 全局命令启动 CLI 版，Unicode 气泡宠物 + 五种眼睛状态。

## 验证

```bash
npm.cmd run smoke
```

## 环境变量

```bash
cp .env.example .env.local
```

`.env.local` 已 gitignore，不要提交密钥。

## 架构

详细架构、演进历史和待办见 [PROGRESS.md](PROGRESS.md)。
