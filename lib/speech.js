/**
 * lib/speech.js — 语音合成文本清洗
 *
 * 把 LLM 输出里的 Markdown 标记去掉，让 TTS 读出来是干净的人话，
 * 避免「### **1.」这类纯符号片段被逐字朗读或导致合成失败。
 * 前端 public/js/call/mouth.js 有对应副本（前端无法 require lib/），改这里记得同步。
 */
function stripMarkdownForSpeech(text) {
  return String(text || '')
    // 链接必须在括号规则之前，否则 [text](url) 先被半角括号规则剥掉 (url) 剩孤儿 [text]
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/```[\s\S]*?```/g, ' ')     // 代码块
    .replace(/`([^`]*)`/g, '$1')         // 行内代码
    .replace(/（[^）]*）/g, '')          // 全角括号注释
    .replace(/\([^)]*\)/g, '')           // 半角括号注释
    .replace(/\|/g, '')                  // 表格分隔符
    .replace(/^#{1,6}\s*/gm, '')         // 标题
    .replace(/\*\*([^*]*)\*\*/g, '$1')   // 加粗
    .replace(/\*([^*]*)\*/g, '$1')       // 斜体
    .replace(/^[-*+]\s+/gm, '')          // 无序列表
    .replace(/^\d+[.、]\s*/gm, '')       // 有序列表
    .replace(/^>\s*/gm, '')              // 引用
    .replace(/[\[\]]/g, '')              // 残余方括号
    .replace(/\s+/g, ' ')
    .trim();
}

module.exports = { stripMarkdownForSpeech };
