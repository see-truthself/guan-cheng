# 通话界面拉伸修复 + 两处展示层修补

## 根因
切 call 模式只 `hidden` 了 chatMode，**sidebar 未隐藏**——sidebar 按窗口等比增长（最宽 420px），call 容器 max-width 500px 在剩余空间居中 → 整体偏左，拉伸越宽偏越多。

## 改动
1. `public/js/app.js` switchMode：
   - 切 call：`sidebar.classList.add('hidden')` + 收起 tool/history 面板
   - 切 chat：还原 sidebar
   - 同时触发 `resizeSidebarForWindow()` 复位 flexBasis
2. `public/css/style.css` 新增类（铁律3合规）：
   - `.call-container` 状态类修正垂直节奏：字幕区加 `min-height` 视觉锚（防中段塌陷）
   - `.call-status` 字体栈换稳定衬线（修"在"字变形）+ 合理字距
3. state.js 无需动（sidebar 引用已在 app.js 作用域）

## 验证
- 烟测全绿
- browser-use 打开 localhost:3000 → 切通话模式截图：居中、无变形字
- 拉伸窗口再截图：等比居中

## 提交
`fix(ui): 通话模式隐藏侧栏修复拉伸偏左 + 字体变形/留白修补`（单独一笔）