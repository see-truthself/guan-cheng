# 阿良 — 江湖酒馆里的 AI 对话伙伴

基于《剑来》角色阿良打造的智能交互体。他不是客服、不是助手，他是你在江湖里认识了二十年的老朋友。

**语音通话 + 文字聊天** 双模式，流式对话，浏览器端语音输入/输出。

## 体验

```
npm install
npm start
```

打开 `http://localhost:3000`，跟阿良聊两句。

## 能力

- **语音通话** — Web Speech API 语音输入，SSE 流式响应，浏览器 speechSynthesis / 阿里云语音合成输出
- **文字聊天** — 流式 SSE 对话，打字机效果
- **完整人格** — 话少到位、有脾气、会怼人、关心人不肉麻。聊天有跳跃感，像真人
- **知己画像** — 根据 `data/confidant.json` 动态注入用户档案，阿良懂你是谁、你经历过什么
- **时间感知** — 根据当前时间调整对话语境（清晨/深夜/午后各有不同的开场）

## 技术栈

- **后端**：Node.js + Express 5
- **AI 模型**：DeepSeek API（OpenAI 兼容接口）
- **语音输出**：阿里云 NLS WebSocket 流式 TTS / 浏览器内置 speechSynthesis
- **语音输入**：Web Speech API，连续识别 + 自动重连
- **前端**：纯 HTML/CSS/JS，无构建工具，水墨风格 UI

## 项目结构

```
server.js          — Express 服务，系统提示词，SSE 流式对话
public/index.html  — 前端 UI，通话状态机，语音/AudioContext 管理
data/confidant.json — 知己档案（用户画像）
```

## 环境变量

```bash
cp .env.example .env
# 填入 DeepSeek API Key（必填）
# 阿里云 TTS 密钥为可选，未配置时自动使用浏览器内置语音
```

## License

MIT
