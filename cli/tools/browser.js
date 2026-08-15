/**
 * tools/browser.js — 已废弃（2026-08-06）
 *
 * CLI 实际通过 lib/agent.js → lib/harness/tools/browser.js 调度浏览器工具。
 * 本文件保留仅向后兼容，请勿在此添加新功能。
 *
 * 搜索链路：百度 API → SearXNG → DuckDuckGo → wttr.in（见 harness 版）
 */
export async function browserTask(task) {
  const { default: harnessBrowser } = await import('../../lib/harness/tools/browser.js');
  const result = await harnessBrowser.run(task);
  return { result, url: '', title: '' };
}

export async function closeBrowser() {
  // Playwright 浏览器已移除，搜索走百度 API + HTTP 降级链
}
