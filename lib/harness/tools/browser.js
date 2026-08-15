/**
 * lib/harness/tools/browser.js — 浏览器/网页工具
 *
 * 搜索链：千帆 V2（enable_web_search）→ SearXNG → DuckDuckGo
 * 天气：wttr.in
 * 抓取：fetch
 */
const path = require('path');
require('dotenv').config({
  path: [
    path.resolve(__dirname, '..', '..', '..', '.env.local'),
    path.resolve(__dirname, '..', '..', '..', '.env'),
  ],
});
const Tool = require('./_base.js');

// ── 千帆 V2 搜索（Bearer 认证，enable_web_search）──
const QIANFAN_BASE = 'https://qianfan.baidubce.com/v2';

async function qianfanSearch(query) {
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
        max_tokens: 400,
        enable_web_search: true,
      }),
    });

    if (!res.ok) {
      console.error('[browser] 千帆搜索 HTTP', res.status);
      return null;
    }

    const data = await res.json();
    if (data.error) {
      console.error('[browser] 千帆搜索 API 错误:', data.error.message);
      return null;
    }

    return data.choices?.[0]?.message?.content || null;
  } catch (err) {
    console.error('[browser] 千帆搜索失败:', err.message);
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
    console.error('[browser] DuckDuckGo 搜索失败:', err.message);
    return null;
  }
}

async function fetchWeather(city) {
  const url = `https://wttr.in/${encodeURIComponent(city)}?format=%l:+%c+%t+%h+%w+%p&lang=zh`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const text = await res.text();
    if (text.includes('Sorry') || text.includes('404')) return null;
    return text.trim();
  } catch { return null; }
}

async function fetchPage(url) {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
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

// ── 搜索降级链 ──
async function searchWeb(query) {
  // 1. 千帆 V2 搜索（AI 总结 + 联网）
  const qfResult = await qianfanSearch(query);
  if (qfResult) return { result: qfResult, url: `https://www.baidu.com/s?wd=${encodeURIComponent(query)}` };

  // 2. SearXNG 公共实例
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

  // 3. DuckDuckGo
  const ddgResult = await duckduckgoSearch(query);
  if (ddgResult) return { result: ddgResult, url: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}` };

  return null;
}

// ── Tool 类 ──
class BrowserTool extends Tool {
  get name() { return 'browser'; }
  get description() { return '搜索网页、查天气或获取 URL 内容。任务可以是"搜索 关键词"、"查天气 城市"、或直接给 URL'; }

  async run(input) {
    try {
      const lower = input.toLowerCase();

      // 天气
      if (lower.includes('天气') || lower.includes('weather')) {
        const city = input.replace(/天气|weather|查询|查一下|明天|今天/gi, '').trim() || '北京';
        const weather = await fetchWeather(city);
        if (weather) return `[浏览器结果]\n${weather}`;
      }

      // 直接 URL
      if (input.startsWith('http')) {
        const text = await fetchPage(input);
        return `[浏览器结果]\n${text}`;
      }

      // 搜索
      const searchQuery = input.replace(/搜索|search|帮我|查一下|查询/gi, '').trim();
      const searchResult = await searchWeb(searchQuery);
      if (searchResult) return `[浏览器结果]\n${searchResult.result}`;

      return `[浏览器结果]\n搜索失败。千帆/SearXNG/DuckDuckGo 均不可达。请检查网络连接后重试。`;
    } catch (err) {
      return `[浏览器结果]\n错误: ${err.message}`;
    }
  }
}

module.exports = new BrowserTool();
