/**
 * lib/harness/tools/browser.js — 浏览器/网页工具
 *
 * 搜索与正文提取统一委托 lib/web-search.js（与 server /api/search 共用一条链）
 * 天气：wttr.in
 */
const Tool = require('./_base.js');
const webSearch = require('../../web-search.js');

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
        const text = await webSearch.readPage(input);
        return `[浏览器结果]\n${text}`;
      }

      // 搜索
      const searchQuery = input.replace(/搜索|search|帮我|查一下|查询/gi, '').trim();
      const searchResult = await webSearch.searchWeb(searchQuery);
      if (searchResult) return `[浏览器结果]\n${searchResult.result}`;

      return `[浏览器结果]\n搜索失败。Tavily/千帆/SearXNG/DuckDuckGo 均不可达。请检查网络连接后重试。`;
    } catch (err) {
      return `[浏览器结果]\n错误: ${err.message}`;
    }
  }
}

module.exports = new BrowserTool();
