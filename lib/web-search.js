/**
 * lib/web-search.js — 网页搜索与正文提取（server /api/search 与 harness browser 工具共用）
 *
 * 搜索链：Tavily（TAVILY_API_KEY，未配置自动跳过）→ 千帆 V2（BAIDU_API_KEY + enable_web_search）
 *         → SearXNG 公共实例 → DuckDuckGo HTML
 * 引擎分发：baidu 优先千帆；google/bing/deep 优先 Tavily；exa 走 Exa API（EXA_API_KEY）
 * 正文提取：Jina Reader（r.jina.ai，免 key 限速）→ fetch 正则兜底
 */
const path = require('path');
require('dotenv').config({
  path: [
    path.resolve(__dirname, '..', '.env.local'),
    path.resolve(__dirname, '..', '.env'),
  ],
});

// ── Tavily（聚合搜索，answer + 结果列表）──
async function tavilySearch(query, { deep = false } = {}) {
  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) return null;
  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        query,
        search_depth: deep ? 'advanced' : 'basic',
        include_answer: deep ? 'advanced' : true,
        max_results: 5,
      }),
    });
    if (!res.ok) {
      console.error('[web-search] Tavily HTTP', res.status);
      return null;
    }
    const data = await res.json();
    const parts = [];
    if (data.answer) parts.push(data.answer);
    for (const r of (data.results || []).slice(0, 5)) {
      parts.push(`${r.title}\n  ${r.url}\n  ${(r.content || '').slice(0, 200)}`);
    }
    return parts.join('\n\n') || null;
  } catch (err) {
    console.error('[web-search] Tavily 失败:', err.message);
    return null;
  }
}

// ── Exa（神经搜索，需 EXA_API_KEY）──
async function exaSearch(query) {
  const apiKey = process.env.EXA_API_KEY;
  if (!apiKey) return null;
  try {
    const res = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ query, numResults: 5, contents: { text: { maxCharacters: 300 } } }),
    });
    if (!res.ok) {
      console.error('[web-search] Exa HTTP', res.status);
      return null;
    }
    const data = await res.json();
    const parts = (data.results || []).map(r => `${r.title}\n  ${r.url}\n  ${(r.text || '').slice(0, 200)}`);
    return parts.join('\n\n') || null;
  } catch (err) {
    console.error('[web-search] Exa 失败:', err.message);
    return null;
  }
}

// ── 千帆 V2 搜索（Bearer 认证，enable_web_search）──
const QIANFAN_BASE = 'https://qianfan.baidubce.com/v2';

async function qianfanSearch(query, maxTokens = 400) {
  const apiKey = process.env.BAIDU_API_KEY;
  if (!apiKey) return null;

  try {
    const res = await fetch(`${QIANFAN_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: process.env.BAIDU_LLM_MODEL || 'ernie-4.5-turbo-32k',
        messages: [{ role: 'user', content: query }],
        max_tokens: maxTokens,
        enable_web_search: true,
      }),
    });

    if (!res.ok) {
      console.error('[web-search] 千帆搜索 HTTP', res.status);
      return null;
    }

    const data = await res.json();
    if (data.error) {
      console.error('[web-search] 千帆搜索 API 错误:', data.error.message);
      return null;
    }

    return data.choices?.[0]?.message?.content || null;
  } catch (err) {
    console.error('[web-search] 千帆搜索失败:', err.message);
    return null;
  }
}

async function duckduckgoSearch(query) {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const results = [];
    const linkRe = /<a[^>]*?class="result__a"[^>]*?href="([^"]*)"[^>]*?>([^<]*)<\/a>/gi;
    let m;
    while ((m = linkRe.exec(html)) !== null) {
      const href = m[1];
      const title = m[2].replace(/<[^>]+>/g, '').trim();
      if (title && href) results.push(`${title}\n  ${href}`);
    }
    return results.slice(0, 8).join('\n') || null;
  } catch (err) {
    console.error('[web-search] DuckDuckGo 搜索失败:', err.message);
    return null;
  }
}

// ── SearXNG 公共实例 ──
async function searxngSearch(query) {
  const searxInstances = ['https://search.sapti.me', 'https://searx.be', 'https://search.bus-hit.me'];
  for (const instance of searxInstances) {
    try {
      const searxUrl = `${instance}/search?q=${encodeURIComponent(query)}&format=json`;
      const res = await fetch(searxUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
      });
      if (res.ok) {
        const data = await res.json();
        const items = data.results || [];
        if (items.length > 0) {
          const results = items.slice(0, 8).map(item => `${item.title}\n  ${item.url}`);
          return { result: results.join('\n'), url: `${instance}/search?q=${encodeURIComponent(query)}` };
        }
      }
    } catch { /* 跳过 */ }
  }
  return null;
}

// ── 搜索降级链 ──
// preferQianfan: 中文引擎（baidu）优先千帆；deep: 用更深的档位
async function searchWeb(query, { preferQianfan = false, deep = false } = {}) {
  const chain = preferQianfan
    ? [
        () => qianfanSearch(query, deep ? 900 : 400),
        () => tavilySearch(query, { deep }),
        () => searxngSearch(query),
        () => duckduckgoSearch(query),
      ]
    : [
        () => tavilySearch(query, { deep }),
        () => qianfanSearch(query, deep ? 900 : 400),
        () => searxngSearch(query),
        () => duckduckgoSearch(query),
      ];

  for (const step of chain) {
    const result = await step();
    if (result) {
      return typeof result === 'string'
        ? { result, url: `https://www.baidu.com/s?wd=${encodeURIComponent(query)}` }
        : result;
    }
  }
  return null;
}

// ── 引擎分发（UI 面板的 5 个引擎 + auto）──
async function searchForEngine(query, engine = 'auto') {
  if (engine === 'exa') {
    const exa = await exaSearch(query);
    if (exa) return { result: exa, url: `https://exa.ai/search?q=${encodeURIComponent(query)}` };
    // 无 key 或失败：回落默认链
    return searchWeb(query);
  }
  if (engine === 'baidu') return searchWeb(query, { preferQianfan: true });
  if (engine === 'deep') return searchWeb(query, { deep: true });
  return searchWeb(query); // google / bing / auto
}

// ── 正文提取 ──

// Jina Reader（免 key，限速约 20 次/分钟）
async function jinaRead(url) {
  try {
    const res = await fetch(`https://r.jina.ai/${url}`, {
      headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'text/plain' },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const text = await res.text();
    return text.trim().slice(0, 6000) || null;
  } catch { return null; }
}

// 正则抓取兜底
async function fetchPage(url) {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(15000),
    });
    const html = await res.text();
    return html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<nav[\s\S]*?<\/nav>/gi, '')
      .replace(/<header[\s\S]*?<\/header>/gi, '')
      .replace(/<footer[\s\S]*?<\/footer>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 3000) || '(页面无文字内容)';
  } catch (err) {
    return `网页抓取失败: ${err.message}`;
  }
}

async function readPage(url) {
  const jina = await jinaRead(url);
  if (jina) return jina;
  return fetchPage(url);
}

module.exports = {
  tavilySearch,
  exaSearch,
  qianfanSearch,
  duckduckgoSearch,
  searxngSearch,
  searchWeb,
  searchForEngine,
  jinaRead,
  fetchPage,
  readPage,
};
