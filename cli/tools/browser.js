/**
 * tools/browser.js — 浏览器/网页工具
 *
 * 用 fetch 直接请求，不启动浏览器（Google/DuckDuckGo 都拦截 headless）。
 * 天气用 wttr.in（免费，无需 key）。
 */

// ── 天气查询（wttr.in，无需 key）──
async function fetchWeather(city) {
  const res = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=%l:+%c+%t+%h+%w+%p\n&lang=zh`);
  const text = await res.text();
  if (text.includes('Sorry') || text.includes('404')) {
    return null;
  }
  return text.trim();
}

// ── 网页内容抓取（fetch + 简单提取）──
async function fetchPage(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
  });
  const html = await res.text();

  // 提取正文（去掉 script/style/nav）
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '')
    .replace(/<header[\s\S]*?<\/header>/gi, '')
    .replace(/<footer[\s\S]*?<\/footer>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 3000);

  return text || '(页面无文字内容)';
}

/**
 * 执行任务
 * @param {string} task - 任务描述
 */
export async function browserTask(task) {
  const result = { result: '', url: '', title: '' };
  const lower = task.toLowerCase();

  try {
    // 天气查询
    if (lower.includes('天气') || lower.includes('weather')) {
      const city = task.replace(/天气|weather|查询|查一下|明天|今天/gi, '').trim() || '北京';
      const weather = await fetchWeather(city);
      if (weather) {
        result.result = weather;
        result.url = `https://wttr.in/${encodeURIComponent(city)}`;
        return result;
      }
    }

    // 直接打开 URL
    if (task.startsWith('http')) {
      result.url = task;
      result.result = await fetchPage(task);
      return result;
    }

    // 搜索 fallback：用 fetch 直接抓搜索结果页面
    // 先用 DuckDuckGo lite（轻量版，不太会拦截）
    const query = encodeURIComponent(task.replace(/搜索|search|帮我|查一下|查询/gi, '').trim());
    const searchUrl = `https://lite.duckduckgo.com/lite/?q=${query}`;
    result.url = searchUrl;

    const searchRes = await fetch(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'text/html',
      },
    });
    const html = await searchRes.text();

    // 提取搜索结果
    const results = [];
    const regex = /<a[^>]+class="result-link"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = regex.exec(html)) && results.length < 5) {
      const title = match[2].replace(/<[^>]+>/g, '').trim();
      const link = match[1];
      if (title) results.push(`${title}\n  ${link}`);
    }

    if (results.length > 0) {
      result.result = results.join('\n');
    } else {
      result.result = `搜索完成，但未提取到结果。原始页面：${searchUrl}`;
    }
    return result;
  } catch (err) {
    result.result = `网页任务失败: ${err.message}`;
    return result;
  }
}

export async function closeBrowser() {
  // 不再需要关闭浏览器
}
