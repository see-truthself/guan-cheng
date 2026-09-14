/**
 * lib/web-search.js — 网页搜索与正文提取（server /api/search 与 harness browser 工具共用）
 *
 * 搜索链：付费源（Tavily / Firecrawl / 千帆 ai_search，配 key 才进链）并行全收——
 *         结果带源标注合并返回，多源互证（免费额度，不竞速不取舍）；
 *         付费段全灭才落免费源 SearXNG×3 + DuckDuckGo 竞速兜底
 * 引擎分发：baidu 千帆作主源；google/deep 优先 Tavily；exa 走 Exa API（EXA_API_KEY）；
 *           firecrawl 走 Firecrawl v2（无 key 也可调，限流低，失败回落默认链）；
 *           Bing 搜索 API 已被微软退役（2025-08），UI 选项已移除，旧值按默认链处理
 * 正文提取：Jina Reader（r.jina.ai，免 key 限速）→ fetch 正则兜底
 */
const path = require('path');
require('./env.js');

// 统一带超时的 fetch：任何 provider 卡死都不许拖垮整条链（Node 17+ AbortSignal.timeout）
function fetchT(url, opts = {}, timeoutMs = 8000) {
  return fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
}

// ── Tavily（聚合搜索，answer + 结果列表）──
async function tavilySearch(query, { deep = false } = {}) {
  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) return null;
  try {
    const res = await fetchT('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        query,
        search_depth: deep ? 'advanced' : 'basic',
        include_answer: deep ? 'advanced' : true,
        max_results: 5,
      }),
    }, 8000);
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
    const res = await fetchT('https://api.exa.ai/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ query, numResults: 5, contents: { text: { maxCharacters: 300 } } }),
    }, 8000);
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

// ── Firecrawl v2 搜索（无 key 可用但共享池限流低；FIRECRAWL_API_KEY 提额提稳）──
async function firecrawlSearch(query) {
  const apiKey = process.env.FIRECRAWL_API_KEY || '';
  try {
    const res = await fetchT('https://api.firecrawl.dev/v2/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // 无 key 时省略 Authorization：空 Bearer 会被部分网关直接 401
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        query,
        limit: 5,
        sources: ['web'],
        // 不带 scrapeOptions：markdown 正文每页 +1 credit 且拖慢响应，读页仍走 readPage(Jina)
      }),
    }, 8000);
    if (!res.ok) {
      console.error('[web-search] Firecrawl HTTP', res.status);
      return null;
    }
    const data = await res.json();
    if (!data.success) {
      console.error('[web-search] Firecrawl success=false');
      return null;
    }
    // v2 按 source 分桶：data.web = [{url, title, description, position}]
    const parts = (data.data?.web || []).slice(0, 5)
      .map(r => `${r.title}\n  ${r.url}\n  ${(r.description || '').slice(0, 200)}`);
    return parts.join('\n\n') || null;
  } catch (err) {
    console.error('[web-search] Firecrawl 失败:', err.message);
    return null;
  }
}

// ── 千帆智能搜索生成（新版 ai_search 接口，带 references）──
const QIANFAN_AI_SEARCH_BASE = 'https://qianfan.baidubce.com/v2/ai_search';

async function qianfanAiSearch(query, { deep = false, instruction = '' } = {}) {
  const apiKey = process.env.BAIDU_API_KEY;
  if (!apiKey) return null;

  try {
    const body = {
      messages: [{ role: 'user', content: query }],
      stream: false,
      search_source: 'baidu_search_v2',
      search_mode: 'auto',
      enable_corner_markers: true,
      enable_deep_search: deep,
      max_completion_tokens: deep ? 4096 : 2048,
    };

    if (instruction) body.instruction = instruction.slice(0, 4000);
    if (process.env.BAIDU_LLM_MODEL) body.model = process.env.BAIDU_LLM_MODEL;

    const res = await fetchT(`${QIANFAN_AI_SEARCH_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    }, 12000); // ai_search 实测 ~10s 返回；再宽也不许超 12s（并行全收下，最慢方决定整链耗时）

    if (!res.ok) {
      console.error('[web-search] 千帆智能搜索 HTTP', res.status);
      return null;
    }

    const data = await res.json();
    if (data.error) {
      console.error('[web-search] 千帆智能搜索 API 错误:', data.error.message);
      return null;
    }

    const result = data.choices?.[0]?.message?.content || null;
    if (!result) return null;

    return {
      result,
      references: data.references || [],
      servedBy: 'qianfan',
    };
  } catch (err) {
    console.error('[web-search] 千帆智能搜索失败:', err.message);
    return null;
  }
}

async function duckduckgoSearch(query) {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  try {
    const res = await fetchT(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    }, 5000);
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

// ── SearXNG 公共实例（三实例并发竞速）──
async function searxngSearch(query) {
  const searxInstances = ['https://search.sapti.me', 'https://searx.be', 'https://search.bus-hit.me'];
  // 无结果/失败都 reject：Promise.any 等的是"第一个真结果"，不是"第一个响应"
  const attempts = searxInstances.map(async (instance) => {
    const searxUrl = `${instance}/search?q=${encodeURIComponent(query)}&format=json`;
    const res = await fetchT(searxUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
    }, 3500);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const items = data.results || [];
    if (items.length === 0) throw new Error('无结果');
    const results = items.slice(0, 8).map(item => `${item.title}\n  ${item.url}`);
    return { result: results.join('\n'), url: `${instance}/search?q=${encodeURIComponent(query)}` };
  });
  try {
    return await Promise.any(attempts);
  } catch { /* 全部实例失败/无结果 */ }
  return null;
}

// ── 搜索降级链 ──
// preferQianfan: 中文引擎（baidu）优先千帆；deep: 用更深的档位
// 返回值带 servedBy：实际服务的 provider，UI 据此如实标注（没配 key 降级时不再冒名）
const PROVIDER_FALLBACK_URL = {
  tavily: q => `https://app.tavily.com/search?q=${encodeURIComponent(q)}`,
  qianfan: q => `https://www.baidu.com/s?wd=${encodeURIComponent(q)}`,
  duckduckgo: q => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
  searxng: q => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
  firecrawl: q => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
};

async function searchWeb(query, { preferQianfan = false, deep = false } = {}) {
  // 无 key 不进 auto 链：共享池限流低，未配 Tavily 的用户会每搜先吃一次 429 再降级
  const firecrawlStep = process.env.FIRECRAWL_API_KEY
    ? [{ provider: 'firecrawl', run: () => firecrawlSearch(query) }]
    : [];
  // 付费源并行全收（preferQianfan 的排序在并行下仅作主源标注，不再独占）
  const keyedChain = preferQianfan
    ? [
        { provider: 'qianfan', run: () => qianfanAiSearch(query, { deep }) },
        { provider: 'tavily', run: () => tavilySearch(query, { deep }) },
        ...firecrawlStep,
      ]
    : [
        { provider: 'tavily', run: () => tavilySearch(query, { deep }) },
        ...firecrawlStep,
        { provider: 'qianfan', run: () => qianfanAiSearch(query, { deep }) },
      ];

  // 包装注意双形态：tavily/firecrawl 等返回字符串，千帆返回对象——
  // 字符串直接 ...r 会展开成 {0:'北',1:'京'...} 索引对象，result 字段就没了
  const keyedCandidates = keyedChain.map(step =>
    step.run().then(r => {
      if (!r) throw new Error(`${step.provider} 无结果`);
      return typeof r === 'string'
        ? { provider: step.provider, result: r }
        : { provider: step.provider, ...r };
    })
  );

  // 并行发出去、结果全要（免费额度，多源互证）——不竞速不取舍
  const settled = await Promise.allSettled(keyedCandidates);
  const winners = settled.filter(s => s.status === 'fulfilled').map(s => s.value);
  if (winners.length > 0) {
    // 多源结果拼一份：带源标注，LLM 可分辨来源；千帆的 references 合并透传
    return {
      result: winners.map(w => `【${w.servedBy || w.provider}】\n${w.result}`).join('\n\n'),
      references: winners.flatMap(w => w.references || []),
      url: (PROVIDER_FALLBACK_URL[winners[0].provider] || PROVIDER_FALLBACK_URL.qianfan)(query),
      servedBy: winners.map(w => w.servedBy || w.provider).join('+'),
    };
  }

  // 免费段一组竞速：searxng（内部三实例已并发）+ duckduckgo，谁先出真结果用谁
  const freeCandidates = [
    searxngSearch(query).then(r => (r ? { provider: 'searxng', ...r } : Promise.reject(new Error('searxng 无结果')))),
    duckduckgoSearch(query).then(r => (r ? { provider: 'duckduckgo', result: r } : Promise.reject(new Error('duckduckgo 无结果')))),
  ];
  try {
    const winner = await Promise.any(freeCandidates);
    return {
      result: winner.result,
      url: winner.url || PROVIDER_FALLBACK_URL[winner.provider](query),
      servedBy: winner.provider,
    };
  } catch { /* 免费段全灭 */ }
  return null;
}

// ── 引擎分发（UI 面板的 5 个引擎 + auto）──
async function searchForEngine(query, engine = 'auto') {
  if (engine === 'exa') {
    const exa = await exaSearch(query);
    if (exa) return { result: exa, url: `https://exa.ai/search?q=${encodeURIComponent(query)}`, servedBy: 'exa' };
    // 无 key 或失败：回落默认链（servedBy 会如实标实际 provider）
    return searchWeb(query);
  }
  if (engine === 'firecrawl') {
    // 手动选引擎：无 key 也直调（共享池限流），失败回落默认链
    const fc = await firecrawlSearch(query);
    if (fc) return { result: fc, url: PROVIDER_FALLBACK_URL.firecrawl(query), servedBy: 'firecrawl' };
    return searchWeb(query);
  }
  if (engine === 'baidu') return searchWeb(query, { preferQianfan: true });
  if (engine === 'deep') return searchWeb(query, { deep: true });
  return searchWeb(query); // google / auto（bing 选项已移除，收到旧值也落这里按默认链处理）
}

// ── 正文提取 ──

// Jina Reader（免 key，限速约 20 次/分钟）
async function jinaRead(url) {
  try {
    const res = await fetch(`https://r.jina.ai/${url}`, {
      headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'text/plain' },
      signal: AbortSignal.timeout(10000),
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
  firecrawlSearch,
  qianfanAiSearch,
  duckduckgoSearch,
  searxngSearch,
  searchWeb,
  searchForEngine,
  jinaRead,
  fetchPage,
  readPage,
};
