# 话题模式 + 技能薄索引 — 设计方案

> 2026-09-03 起草。核心思想：**观澄上下文里只放"我有什么"的索引，"怎么用"全部留在 Obsidian，按需取用**（祥瑞薄索引架构的内化）。

## 一、目标

1. Web UI 面对面加**话题模式**：口语模式（对接语料库）、经济研讨模式（金融系列+地缘战争+宗教叙事+L4-个人思考 跨界交叉），后续可自增
2. **技能/工具薄索引**：从 Claude Code 等环境迁移 skills，挂技能树/工具树；观澄只索引不装载，用时去 vault 读详情
3. 侧栏技能树/工具树从空架子接真数据

## 二、现有地基（盘点确认）

| 已有 | 位置 | 复用方式 |
|---|---|---|
| 神聚 focus（自动检测陪伴/陪练/写作/闲聊） | lib/rhythm.js detectFocus | 模式期间跳过自动检测，模式即 focus |
| confidant 多模式 overlay | lib/persona.js loadConfidant(mode) + buildModeExtraSections | **不碰**——那是人格模式；话题模式走独立通道，正交 |
| vault 检索 + 权限门禁 | lib/obsidian-retrieval.js（BM25 + restricted 关键词） | 加"模式目录集"参数 + 模式内 restricted 放行 |
| 外部知识注入口 | buildPersonaPrompt 的 opts.l4Block | 模式检索结果从这进 prompt |
| LLM 翻 vault 的工具 | harness knowledge 工具（function calling） | 技能详情按需读取的载体，零新基建 |
| 侧栏技能树/工具树 | sidebar.js（已清空，localStorage 只读不写） | 渲染源改造 |

## 三、设计一：话题模式

### 模式定义放 vault（不放 data/）

一模式一 md，`00.系统/观澄模式/`，frontmatter 配置 + 正文给 LLM 的指导文本。用户在 Obsidian 里直接编辑模式，观澄读取（缓存 + mtime 失效，参照 services/identity.js 模式）。

```markdown
---
name: 经济研讨
desc: 金融史 × 地缘政治 × 宗教叙事的跨界讨论
sources: [金融系列, 地缘战争, 宗教叙事, L4-个人思考]   # 模式内检索目录集
unlockRestricted: true    # 模式 = 用户显式授权，restricted 门禁放行
icon: 📊
---
你现在处于经济研讨模式。讨论金融、货币、霸权话题时：
- 主动引用四本书的蒸馏笔记（布雷顿森林、汉密尔顿、大萧条…），标出处
- 鼓励跨界：金融现象连到地缘博弈、宗教叙事的历史纵深
- 接入用户的 L4 思考时注明"你曾想过…"，与他已有的观点对话而非另起炉灶
- 用户的"三书共振"笔记是交叉视角的现成样本，优先参考
```

口语模式同构：`sources: [50.个人/语料库]`，正文写陪练规则（纠音→正确表达→用法点评，TTS 读示范句）。

### 链路改动

```
前端模式面板（工具面板同款交互）
  → POST /api/chat { message, topicMode: '经济研讨' }
  → routes/chat.js：
      1. topicMode 存在 → 读 vault 模式 md（缓存）
      2. buildPersonaPrompt 注入模式正文（新参数 modeBlock，与 focus 提示互斥）
      3. 检索：retrieveWithSources(query, { modeDirs: 模式.sources, unlockRestricted })
  → obsidian-retrieval.js：
      - modeDirs 存在 → 只搜这些目录（不再全 vault 评分）
      - unlockRestricted → checkPermission 跳过关键词门禁（private 仍禁）
```

### 与 focus 的关系

手动模式**覆盖**自动 focus 检测（用户显式选择 > 算法猜测）；退出模式后恢复自动。退出：模式面板点"退出"（同搜索模式退出交互）。是否加"N 轮不相关自动衰减"——**暂不做**，先保持显式进出，行为可预期。

## 四、设计二：技能薄索引

### vault 目录规范：`00.系统/观澄技能/`

一技能一 md（观澄版 SKILL.md）：

```markdown
---
name: 口语陪练
desc: 英语口语练习，纠音纠词，给地道表达
triggers: [练口语, 口语, 英语对话, spoken english]
icon: 🗣️
---
# 详细用法（LLM 用到时才被读进上下文）

## 流程
1. 用户说一句英语（语音或文字）
2. 先纠音：指出发音问题，给音标
3. 再纠词：中式表达 → 地道表达，解释差别
4. 示范句用 TTS 读一遍（调用语音链路）
…

## 语料
优先检索 50.个人/语料库 的分类语料，按话题匹配…
```

### prompt 只注入索引行

buildPersonaPrompt 加 `skillIndexBlock`（routes/chat.js 组装）：

```
【技能索引】你掌握以下技能。判断当前对话需要某个技能时，用 knowledge 工具
检索"观澄技能/<名字>"读取详细用法，按其中流程执行：
- 口语陪练：英语口语练习，纠音纠词
- 经济研讨：金融×地缘×宗教跨界讨论
```

每行 ≈20 字。10 个技能 ≈ 250 字。**详情永不进 system prompt**。

### 触发机制（双路）

- **被动**：LLM 看索引行自行判断（如上）
- **主动**：triggers 交给 lib/router.js 意图分类——命中触发词时，router 把对应技能的**详情直接注入该轮**（省一次工具调用），并在工具白名单里放行 knowledge

### Claude Code skills 迁移

手工挑、不批量导（祥瑞原则：内化不是安装）。转换规则：SKILL.md 的 name/description → frontmatter name/desc；正文按观澄语境重写（Claude Code 的工具名换成观澄的工具名）；references/ 内容合并进正文或拆成同目录子 md。可写 `scripts/convert-skill.js` 半自动化，但迁移决策人工。

## 五、设计三：技能树/工具树真数据

- 新端点 `GET /api/vault-skills`：扫 `00.系统/观澄技能/`，返回 `[{name, desc, icon}]`（frontmatter 摘要，不读正文）
- sidebar.js renderSkillsSection 数据源从 localStorage 改为 fetch 该端点；工具树同构（工具 = 技能的子集视图，`kind: tool` 的技能）
- 点击行为升级：技能树点击 → 进入对应话题模式 / 填触发语（比现在"填 prompt 前缀"有用）

## 六、分期

| Phase | 内容 | 交付判据 |
|---|---|---|
| 1 话题模式 | 模式 md 规范 + chat 链路 + 检索目录集/解锁 + 前端面板（口语、经济研讨两个模式文件） | 进经济模式聊"美元"，观澄引用布雷顿森林笔记且标注出处 |
| 2 薄索引 | 观澄技能目录 + skillIndexBlock + router triggers + 2~3 个种子技能 | 说"练口语"自动带出陪练流程；闲聊时 prompt 无技能详情 |
| 3 真数据 | /api/vault-skills + 侧栏改造 + skills 迁移指南 | 侧栏技能树显示 vault 技能，点击可进模式 |

## 七、待决策

1. 模式正文 max_chars 上限（暂定 600，防模式 md 越写越长撑爆 prompt）
2. 经济模式 sources 里"金融系列"解锁后，话题种子（topicSeeds）是否也把金融系列纳入轮换（现在 seeds 只从 L4/金融/地缘/宗教取——已含，无需改，确认即可）
3. 技能详情读取走 knowledge 工具（BM25 按标题命中，够用）vs 专用端点（精确但加基建）——方案取前者，观察命中率再定
