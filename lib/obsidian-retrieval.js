/**
 * lib/obsidian-retrieval.js — Obsidian Vault 检索 + 话题种子
 *
 * 权限等级：
 *   public       — 自由检索
 *   restricted   — 需用户输入命中关键词，或主动询问
 *   private      — 禁止自动检索，仅手动摘要
 */
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', 'data', 'obsidian-config.json');
let config = null;

function loadConfig() {
  if (config) return config;
  try {
    config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
  } catch (e) {
    console.warn('[obsidian] 配置加载失败，使用默认:', e.message);
    config = {
      vault: path.resolve('C:\\Users\\ZhuanZ\\Documents\\Obsidian Vault'),
      maxBudget: 1500,
      defaultMaxFiles: 2,
      directories: {},
      topicSeeds: { enabled: false }
    };
  }
  return config;
}

// 简易中英混合分词：英文整词 + 中文单字 + 中文双字词（bigram，匹配更准）
function tokenize(text) {
  if (!text || typeof text !== 'string') return [];
  const cleaned = text
    .replace(/[。！？；：，、""''（）\[\]【】\s\n\r]+/g, ' ')
    .trim();
  if (!cleaned) return [];

  const tokens = [];
  // 按英文单词边界分割，中文逐字 + 双字词
  const segments = cleaned.split(/([a-zA-Z]+)/);
  for (const seg of segments) {
    if (!seg) continue;
    if (/^[a-zA-Z]+$/.test(seg)) {
      // 英文单词：整体保留（长度≥2）
      if (seg.length >= 2) tokens.push(seg.toLowerCase());
    } else {
      // 中文：逐字
      const chars = [...seg].filter(ch => ch.trim());
      for (const ch of chars) tokens.push(ch);
      // 双字词：比单字匹配更少误伤（如「美元」不再被「美」+「元」各自乱配）
      for (let i = 0; i < chars.length - 1; i++) tokens.push(chars[i] + chars[i + 1]);
    }
  }
  return tokens;
}

// BM25-like 评分：标题命中 > 正文命中；双字词/英文词 > 单字
function scoreFile(content, filename, queryTokens) {
  if (!queryTokens.length) return 0;
  const lowerName = filename.toLowerCase();
  const lowerBody = content.toLowerCase();
  let score = 0;
  for (const token of queryTokens) {
    const lower = token.toLowerCase();
    const weight = token.length >= 2 ? 3 : 1;
    if (lowerName.includes(lower)) score += weight * 8; // 文件名命中权重高
    const regex = new RegExp(lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
    const matches = lowerBody.match(regex);
    if (matches) score += weight * (10 + matches.length);
  }
  return score;
}

// 检查是否有权限检索该目录
function checkPermission(dirName, userQuery = '') {
  const cfg = loadConfig();
  const dirConfig = cfg.directories?.[dirName];
  if (!dirConfig) return { allowed: true, level: 'public' };

  const level = dirConfig.level || 'public';

  if (level === 'private') {
    if (dirConfig.denyAutoRetrieve) return { allowed: false, level, reason: 'private' };
  }

  if (level === 'restricted') {
    // 检查关键词
    if (dirConfig.requireKeyword) {
      let keywords = [];
      if (Array.isArray(dirConfig.requireKeyword)) {
        keywords = dirConfig.requireKeyword;
      } else if (typeof dirConfig.requireKeyword === 'string') {
        keywords = [dirConfig.requireKeyword];
      } else {
        // boolean true: 用目录名本身作为关键词
        keywords = [dirName];
      }
      const lowerQuery = userQuery.toLowerCase();
      const queryTokens = tokenize(userQuery);
      const hasMatch = keywords.some(kw => {
        const keyword = String(kw).toLowerCase();
        return lowerQuery.includes(keyword) || queryTokens.some(t => t.toLowerCase().includes(keyword));
      });
      if (!hasMatch) return { allowed: false, level, reason: 'restricted-no-keyword' };
    }
  }

  return { allowed: true, level };
}

// 核心检索
function buildRetrievalResult(items, directories, budget) {
  const sources = [];
  const results = items.map(item => {
    const title = item.file.replace(/\.md$/, '');
    const body = item.content.replace(/^---[\s\S]*?---/, '').trim();
    const level = directories[item.dir]?.level || 'public';
    const tag = level === 'restricted' ? '【受限授权】' : '';
    sources.push(`${item.dir}/${title}`);
    return `【${tag}${item.dir} / ${title}】\n${body}`;
  });

  let context = results.join('\n\n---\n\n');
  if (context.length > budget) context = `${context.slice(0, budget)}\n...(截断)`;
  return { context, sources: [...new Set(sources)] };
}

/**
 * 递归收集目录下所有 .md（知识库采用 sources/entities/concepts 子目录组织）。
 * 跳过隐藏目录（.obsidian 等），返回 [{ rel, path }]，rel 为相对该目录的路径。
 */
function walkMdFiles(dir, rel = '', out = [], depth = 0) {
  if (depth > 4) return out; // 防深层递归
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const fp = path.join(dir, e.name);
    const rp = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walkMdFiles(fp, rp, out, depth + 1);
    else if (e.isFile() && e.name.endsWith('.md')) out.push({ rel: rp, path: fp });
  }
  return out;
}

function retrieveWithSources(query, maxFiles = 2) {
  const cfg = loadConfig();
  const vault = cfg.vault || path.resolve('C:\\Users\\ZhuanZ\\Documents\\Obsidian Vault');
  if (!fs.existsSync(vault)) return { context: '', sources: [] };

  const queryTokens = tokenize(query);
  if (!queryTokens.length) return { context: '', sources: [] };

  // 收集可检索目录
  const dirs = cfg.directories || {};
  const allowedDirs = Object.entries(dirs)
    .filter(([name, conf]) => {
      const perm = checkPermission(name, query);
      return perm.allowed;
    })
    .map(([name]) => name);

  if (!allowedDirs.length) return { context: '', sources: [] };

  // 读取并评分文件
  const scored = [];
  for (const dirName of allowedDirs) {
    const dirPath = path.join(vault, dirName);
    if (!fs.existsSync(dirPath)) continue;

    const dirConf = dirs[dirName] || {};
    const maxFiles = dirConf.maxFiles || cfg.defaultMaxFiles || 2;
    const maxChars = dirConf.maxChars || 3000;

    // 递归收集所有 .md（含 sources/entities/concepts 子目录，否则知识库内容读不到）
    const files = walkMdFiles(dirPath);

    for (const file of files) {
      let content = '';
      try {
        content = fs.readFileSync(file.path, 'utf-8');
      } catch (e) { continue; }

      const snippet = content.slice(0, maxChars);
      const score = scoreFile(snippet, file.rel, queryTokens);
      if (score > 0) {
        scored.push({ file: file.rel, dir: dirName, score, content: snippet });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, maxFiles);
  if (!top.length) return { context: '', sources: [] };
  return buildRetrievalResult(top, dirs, cfg.maxBudget || 1500);
}

function retrieve(query, maxFiles = 2) {
  return retrieveWithSources(query, maxFiles).context;
}

// 话题种子：从指定来源随机选一篇
function getTopicSeed() {
  const cfg = loadConfig();
  if (!cfg.topicSeeds?.enabled) return null;

  const sources = cfg.topicSeeds.sources || [];
  if (!sources.length) return null;

  const vault = cfg.vault;
  const candidates = [];

  for (const dirName of sources) {
    const dirPath = path.join(vault, dirName);
    if (!fs.existsSync(dirPath)) continue;
    const perm = checkPermission(dirName);
    if (!perm.allowed) continue;

    const files = walkMdFiles(dirPath);

    for (const file of files) {
      try {
        const content = fs.readFileSync(file.path, 'utf-8');
        const excerpt = content.replace(/^---[\s\S]*?---/, '').trim().slice(0, 800);
        if (excerpt.length > 50) {
          candidates.push({
            title: file.rel.replace(/\.md$/, ''),
            dir: dirName,
            excerpt
          });
        }
      } catch (e) { continue; }
    }
  }

  if (!candidates.length) return null;

  // 随机选一个，优先选最近修改的
  const seed = candidates[Math.floor(Math.random() * candidates.length)];
  const tpl = cfg.topicSeeds.promptTemplate || '你刚刚想到一段值得聊的内容：\n【{title}】\n{excerpt}\n\n自然地把它带进对话，不要生硬。';
  const prompt = tpl
    .replace('{title}', seed.title)
    .replace('{excerpt}', seed.excerpt);

  return { prompt, source: `${seed.dir}/${seed.title}` };
}

module.exports = {
  retrieve,
  retrieveWithSources,
  buildRetrievalResult,
  getTopicSeed,
  checkPermission,
  loadConfig,
  walkMdFiles,
  tokenize,
  scoreFile,
};
