/**
 * tools/browser.js — Playwright 浏览器工具
 *
 * 用系统已安装的 Chrome，不依赖 Playwright 下载。
 */

import { chromium } from 'playwright';

const CHROME_PATH = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

let browser = null;
let context = null;
let page = null;

async function getBrowser() {
  if (!browser) {
    browser = await chromium.launch({
      headless: true,
      executablePath: CHROME_PATH,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu'],
    });
    context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    });
    page = await context.newPage();
  }
  return { browser, context, page };
}

/**
 * 执行浏览器任务
 * @param {string} task - 任务描述（如"搜索 xxx"、"打开 xxx 页面"）
 * @returns {{ result: string, url?: string, title?: string }}
 */
export async function browserTask(task) {
  const { page: pg } = await getBrowser();
  const result = { result: '', url: '', title: '' };

  try {
    const lower = task.toLowerCase();

    // 搜索任务
    if (lower.includes('搜索') || lower.includes('search')) {
      const query = task.replace(/搜索|search/gi, '').trim();
      await pg.goto(`https://www.google.com/search?q=${encodeURIComponent(query)}`);
      result.url = pg.url();
      result.title = await pg.title();

      // 提取搜索结果标题和链接
      const items = await pg.evaluate(() => {
        const results = [];
        document.querySelectorAll('div.g').forEach(el => {
          const titleEl = el.querySelector('h3');
          const linkEl = el.querySelector('a');
          if (titleEl && linkEl) {
            results.push(`${titleEl.textContent}\n  ${linkEl.href}`);
          }
        });
        return results.slice(0, 5).join('\n');
      });
      result.result = items || '未找到搜索结果';
      return result;
    }

    // 打开页面并抓取内容
    await pg.goto(task.startsWith('http') ? task : `https://www.google.com/search?q=${encodeURIComponent(task)}`);
    result.url = pg.url();
    result.title = await pg.title();

    // 提取页面正文内容
    const content = await pg.evaluate(() => {
      const el = document.querySelector('article, main, .content, body');
      if (!el) return '';
      return el.innerText.slice(0, 2000);
    });
    result.result = content || '(页面无文字内容)';
    return result;
  } catch (err) {
    result.result = `浏览器任务失败: ${err.message}`;
    return result;
  }
}

export async function closeBrowser() {
  if (context) { await context.close(); context = null; page = null; }
  if (browser) { await browser.close(); browser = null; }
}
