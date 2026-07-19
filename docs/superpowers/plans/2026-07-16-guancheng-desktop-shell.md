# 观澄桌面壳 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在不改变现有聊天、DashScope TTS、人设与记忆行为的前提下，让观澄作为 Windows 桌面应用启动。

**Architecture:** Electron 主进程负责启动现有 Express 服务并创建单一窗口；渲染进程继续加载现有 `public/` 页面。`server.js` 暴露显式启动函数，使命令行与桌面端共享同一个服务启动逻辑，并避免端口重复监听。

**Tech Stack:** Node.js、Express 5、Electron、electron-builder、现有静态 HTML/CSS/JavaScript。

---

### Task 1: 为服务启动建立可测试边界

**Files:**
- Modify: `server.js`
- Modify: `scripts/smoke-test.js`

- [ ] **Step 1: 写入失败测试**

在 `testServerExportsStartFunction` 中要求 `require('../server')` 导出 `startServer`，并要求重复调用返回同一个 server 实例。

- [ ] **Step 2: 运行烟测并确认失败**

Run: `npm run smoke`

Expected: `TypeError` 或断言失败，指出 `startServer` 尚不存在。

- [ ] **Step 3: 最小实现**

将末尾的直接 `app.listen` 提取为 `startServer(port)`；保留 `node server.js` 的启动行为，并导出 `{ app, startServer }`。

- [ ] **Step 4: 运行烟测并确认通过**

Run: `npm run smoke`

Expected: 所有现有测试与新增测试输出 `ok`。

### Task 2: 添加 Electron 主进程和启动验证

**Files:**
- Create: `desktop/main.js`
- Create: `desktop/server-health.js`
- Modify: `scripts/smoke-test.js`

- [ ] **Step 1: 写入失败测试**

测试 `waitForServer` 在一个返回 200 的探针上 resolve，并在达到最大尝试次数时 reject。

- [ ] **Step 2: 运行烟测并确认失败**

Run: `npm run smoke`

Expected: `Cannot find module '../desktop/server-health'`。

- [ ] **Step 3: 最小实现**

`desktop/server-health.js` 导出接受注入探针的 `waitForServer`；`desktop/main.js` 调用 `startServer`、等待 `/api/confidant` 可访问，再创建仅一个 `BrowserWindow` 加载本地地址。

- [ ] **Step 4: 运行烟测并确认通过**

Run: `npm run smoke`

Expected: 所有测试输出 `ok`。

### Task 3: 配置桌面启动与 Windows 打包

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `scripts/smoke-test.js`

- [ ] **Step 1: 写入失败测试**

要求 `package.json` 的 `main` 是 `desktop/main.js`，且有 `desktop`、`dist` 脚本和 Windows NSIS 打包配置。

- [ ] **Step 2: 运行烟测并确认失败**

Run: `npm run smoke`

Expected: 断言指出桌面入口或脚本缺失。

- [ ] **Step 3: 最小实现**

添加 `electron` 与 `electron-builder` 开发依赖；`desktop` 脚本运行 Electron，`dist` 脚本生成 Windows 安装包。打包文件包含 `server.js`、`public/`、`data/`、`lib/` 和 `scripts/`，并关闭 asar 以确保 TTS Python 脚本可执行。

- [ ] **Step 4: 运行验证**

Run: `npm run smoke`，然后 `npm run desktop`。

Expected: 烟测全绿；桌面窗口显示观澄界面，文字聊天与 DashScope TTS 可用。

### Task 4: 完成迁移说明

**Files:**
- Modify: `README.md`

- [ ] **Step 1: 添加桌面启动说明**

说明 `npm run desktop` 用于开发启动、`npm run dist` 用于生成 Windows 安装包；明确本阶段仍沿用浏览器语音识别，FunASR 耳朵属于下一阶段。

- [ ] **Step 2: 最终验证**

Run: `npm run smoke`

Expected: 所有测试输出 `ok`。
