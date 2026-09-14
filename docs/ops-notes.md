# 运维笔记 (ops-notes)

> 环境事实与踩坑记录。改环境就更新这里，别让下一个人重新踩一遍。

## ASR
- 端点已改为 StepFun `/v1/audio/asr/sse`
- 请求改为 JSON + base64 + pcm_s16le，前端仍发 webm/opus，后端 ffmpeg 转码
- **根因**：SSE 解析器只读了 `transcript.text.delta`，漏了 `transcript.text.done` 的顶层 `text`
- 前端增加 ASR 垃圾过滤：过短、重复 5+ 次、含非法字符直接丢弃

## TTS
- DashScope 是唯一 TTS 路径
- 修复 30s 超时后音频残留问题：timeout 调用 `stopAudio()`，不再只靠 `done` 标志
- `done` 标志防止 `onended` / `reject` 双重触发，避免“两个声音”

## 环境
- ffmpeg 绝对路径：`C:\Users\ZhuanZ\AppData\Local\Microsoft\WinGet\Links\ffmpeg.exe`
- Node.js v24.14.1，Express 5.x
- **Node 新家（2026-09-13）**：`D:\agents\runtime\node\`（D 盘重组为 agent 磁盘）。
  布局铁律：`node_modules`（npm 本体）必须与 node.exe 同目录，否则 npm.cmd 解析不了 prefix。
  本机 shell PATH 未含该目录，命令前需 `export PATH="/d/agents/runtime/node:$PATH"`；
  建议 Windows 系统 PATH 永久加上 `D:\agents\runtime\node`
- Python 3.12.9 已装但 PATH 未生效，暂缓迁移

## 本次会话修复
- ASR SSE 解析根因：漏读 `transcript.text.done` 顶层 `text`，已修复
- TTS 30s 超时残留：超时调用 `stopAudio()` + `done` 标志防双重触发
- 前端新增 ASR 垃圾过滤：过短、重复 5+ 次、含非法字符直接丢弃

## Git
- 工作区脏，记忆文件在暂存区标为删除，需尽快提交保护
