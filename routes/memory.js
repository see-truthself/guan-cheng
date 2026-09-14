/**
 * routes/memory.js — 记忆相关路由：/api/knowledge
 *
 * 职责：Obsidian vault 检索
 */

const express = require('express');
const router = express.Router();
const obsidianRetrieval = require('../lib/obsidian-retrieval.js');

// 知识库：笔记/档案检索（Obsidian vault）
router.post('/', async (req, res) => {
  const { action = 'query', query, data } = req.body || {};
  if (action === 'query') {
    if (!query) return res.status(400).json({ error: '缺少 query' });
    const { context, sources } = obsidianRetrieval.retrieveWithSources(query, 3);
    res.json({
      action,
      results: context ? [context] : [],
      sources,
      note: sources.length ? undefined : '知识库中没有找到相关笔记',
    });
  } else if (action === 'list') {
    const cfg = obsidianRetrieval.loadConfig();
    res.json({
      action,
      directories: Object.entries(cfg.directories || {}).map(([name, c]) => ({
        name, level: c.level || 'public', description: c.description || '',
      })),
    });
  } else {
    res.json({ action, results: [], note: '该操作暂未开放' });
  }
});

module.exports = router;
