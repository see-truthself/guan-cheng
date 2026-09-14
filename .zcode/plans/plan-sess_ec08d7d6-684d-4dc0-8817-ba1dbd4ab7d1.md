## 第一阶段收尾 + 第二阶段实施

### 已完成（代码在工作区，已通过浏览器验证）
- 后端：`lib/storage/ui-store.js`（data/ui-store/ JSON 存储）+ `/api/ui` 路由（snapshot / import / sessions-list / session CRUD / call-today / call-history）
- 前端 `sessions.js`：写穿透（就绪门禁防竞态）+ 启动 adopt-or-migrate（前端发起迁移，后端只接收）
- 前端 `state.js`：loadPersisted 推迟到 DOMContentLoaded 并 await `__uiStoreReady`——渲染单路径化，时序竞态已消除（实测 50 条气泡完整恢复）
- 真相源边界已守住：ui-store = 会话 UI 结构；events.jsonl = 记忆；互不读写

### 剩余步骤

1. **第一阶段验收收尾**
   - `node --check` 全部改动文件 + `npm run smoke` 全绿
   - 完整验收重跑一遍：清空 localStorage → 刷新 → 会话/气泡/面对面记录恢复
   - 提交：`feat(storage): 会话UI结构持久化到服务端（localStorage 降级为缓存）`

2. **第二阶段：agent 改动纪律**
   - `.githooks/pre-commit`：提交前自动跑 `npm run smoke`，失败拒绝提交
   - `git config core.hooksPath .githooks`（钩子随仓库走）
   - AGENTS.md 加三条铁律：agent 改动只在分支；提交前必过烟测（钩子强制）；改动现有配色体系需先提出讨论，新样式只用新类名
   - 提交：`chore(git): pre-commit 烟测门禁 + agent 协作铁律`

3. 阶段三（节奏埋点）、阶段四（server.js 拆分）本轮不动，按既定计划后续做。