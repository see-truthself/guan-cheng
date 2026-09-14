/**
 * lib/harness/tools/browser.js — 浏览器/网页工具
 *
 * 搜索与正文提取统一委托 lib/web-search.js（与 server /api/search 共用一条链）
 * 天气：wttr.in
 */
const Tool = require('./_base.js');
const webSearch = require('../../web-search.js');

// wttr.in 是免费服务，限流时返回带 Sorry 的页面；结果缓存 10 分钟，防连环打
const WEATHER_TTL_MS = 10 * 60 * 1000;
const weatherCache = new Map(); // city → { ts, text }

async function fetchWeather(city) {
  const cached = weatherCache.get(city);
  if (cached && Date.now() - cached.ts < WEATHER_TTL_MS) return cached.text;
  const url = `https://wttr.in/${encodeURIComponent(city)}?format=%l:+%c+%t+%h+%w+%p&lang=zh`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.includes('Sorry') || text.includes('404')) return null;
    const trimmed = text.trim();
    if (!trimmed) return null;
    weatherCache.set(city, { ts: Date.now(), text: trimmed });
    return trimmed;
  } catch { return null; }
}

// ── Tool 类 ──
class BrowserTool extends Tool {
  get name() { return 'browser'; }
  get description() { return '搜索网页、查天气或获取 URL 内容。任务可以是"搜索 关键词"、"查天气 城市"、或直接给 URL'; }

  async run(input) {
    try {
      const lower = input.toLowerCase();

      // 天气：命中即返回，绝不跌进搜索链（实测曾静默降级烧 10s+）
      if (lower.includes('天气') || lower.includes('weather')) {
        const city = input.replace(/天气|weather|查询|查一下|明天|今天/gi, '').trim() || '北京';
        const weather = await fetchWeather(city);
        if (weather) return `[浏览器结果]\n${weather}`;
        return `[浏览器结果]\n天气源（wttr.in）暂时不可用或被限流，稍后再试；不要再用搜索兜底查天气。`;
      }

      // 直接 URL
      if (input.startsWith('http')) {
        const text = await webSearch.readPage(input);
        return `[浏览器结果]\n${text}`;
      }

      // 搜索
      const searchQuery = input.replace(/搜索|search|帮我|查一下|查询/gi, '').trim();
      const searchResult = await webSearch.searchWeb(searchQuery);
      if (searchResult) return `[浏览器结果]\n${searchResult.result}`;

      return `[浏览器结果]\n搜索失败。Tavily/Firecrawl/千帆/SearXNG/DuckDuckGo 均不可达。请检查网络连接后重试。`;
    } catch (err) {
      return `[浏览器结果]\n错误: ${err.message}`;
    }
  }
}

module.exports = new BrowserTool();
