/**
 * lib/speech.js — 语音合成文本清洗
 *
 * 把 LLM 输出里的 Markdown 标记去掉，让 TTS 读出来是干净的人话，
 * 避免「### **1.」这类纯符号片段被逐字朗读或导致合成失败。
 * 前端 call-state.js 有同逻辑的内联副本（前端无法 require lib/）。
 */
function stripMarkdownForSpeech(text) {
  return String(text || '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // 链接（必须先于括号规则，否则 (url) 被剥掉剩孤儿 [text]）
    .replace(/（[^）]*）/g, '')          // 全角括号注释
    .replace(/\([^)]*\)/g, '')           // 半角括号注释
    .replace(/```[\s\S]*?```/g, ' ')     // 代码块
    .replace(/`([^`]*)`/g, '$1')         // 行内代码
    .replace(/^#{1,6}\s*/gm, '')         // 标题
    .replace(/\*\*([^*]*)\*\*/g, '$1')   // 加粗
    .replace(/\*([^*]*)\*/g, '$1')       // 斜体
    .replace(/^[-*+]\s+/gm, '')          // 无序列表
    .replace(/^\d+[.、]\s*/gm, '')       // 有序列表
    .replace(/^>\s*/gm, '')              // 引用
    .replace(/\s+/g, ' ')
    .trim();
}

module.exports = { stripMarkdownForSpeech };
