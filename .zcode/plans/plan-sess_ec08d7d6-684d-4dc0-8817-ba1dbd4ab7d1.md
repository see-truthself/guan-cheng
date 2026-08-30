## 接通工具栏：📖 知识库 + 🌐 搜索环境

### 已就绪（之前已落盘，不再动）
- `data/obsidian-config.json` 对准新 vault，检索已验证 4/4 命中
- `lib/obsidian-retrieval.js` 检索升级（双字词分词 + 标题加权）

### 1. 新建 `lib/web-search.js`（搜索统一模块）
把 `browser.js` 里的千帆/SearXNG/DuckDuckGo 逻辑抽出共用，新增：
- Tavily 槽位（读 `TAVILY_API_KEY`，未配置自动跳过）、Exa 槽位（`EXA_API_KEY`）
- Jina Reader 免 key 读网页正文（`r.jina.ai`），失败回落现有正则抓取
- `browser.js` 改为委托此模块，行为不变

### 2. `server.js` 两个桩落地（只动这两个函数）
- `/api/search`：URL → Jina 读正文；否则按 engine 分发——baidu→千帆（现在就能用）、google/bing/deep→Tavily（无 key 回落千帆兜底）、exa→Exa（无 key 返回提示）
- `/api/knowledge`：query→真实 vault 检索返回笔记+来源；list→返回目录清单

### 3. 前端接线
- **搜索环境（持续模式）**：点 🌐 选引擎后，输入框进入搜索模式（placeholder 变化提示），每条输入都执行搜索并显示 🔍 结果气泡；再点 🌐 或面板里「退出搜索」回到聊天。普通聊天不受影响。
- **知识库**：`翻笔记：`/`查档案：` 前缀 → 调 `/api/knowledge` 显示 📖 笔记摘录 + 来源。

### 4. `.env.example` 补槽位
`TAVILY_API_KEY` / `EXA_API_KEY` 注释行（你以后注册了填 `.env.local` 即启用，不改代码）

### 验证与提交
- 权限门控补验（金融关键词、50.个人 拒绝）+ `npm run smoke` + curl 实测两接口
- **不提交 git**：chat.js/server.js 里混着你未完成的 rhythm 改动，等它完成后一起提交