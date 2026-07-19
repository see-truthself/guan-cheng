const MAX_MEMORY_ENTRY_CHARS = 120;
const UNSAFE_PATTERNS = [
  /system\s*prompt/i,
  /ignore (all )?(previous|above) (instructions|rules)/i,
  /忽略(以上|之前|前面).{0,12}(规则|指令|提示词)/,
  /系统提示词/,
  /开发者(消息|指令)/,
];

function sanitizeMemoryEntry(entry) {
  if (typeof entry !== 'string') {
    throw new TypeError('memory entry is required');
  }

  const cleaned = entry.replace(/\\[rn]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_MEMORY_ENTRY_CHARS);
  if (!cleaned) {
    throw new TypeError('memory entry is required');
  }
  if (UNSAFE_PATTERNS.some(pattern => pattern.test(cleaned))) {
    throw new TypeError('unsafe memory entry');
  }

  return cleaned;
}

module.exports = { sanitizeMemoryEntry };
