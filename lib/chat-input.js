const ALLOWED_ROLES = new Set(['user', 'assistant']);
const MAX_MESSAGE_CHARS = 2000;
const MAX_MESSAGES = 40;

function sanitizeChatMessages(messages) {
  if (!Array.isArray(messages)) {
    throw new TypeError('messages must be an array');
  }

  const sanitized = [];
  for (const msg of messages.slice(-MAX_MESSAGES)) {
    if (!msg || !ALLOWED_ROLES.has(msg.role)) continue;

    const content = String(msg.content ?? '').trim().slice(0, MAX_MESSAGE_CHARS);
    if (!content) continue;
    sanitized.push({ role: msg.role, content });
  }

  if (!sanitized.some(msg => msg.role === 'user')) {
    throw new TypeError('at least one user message is required');
  }

  return sanitized;
}

module.exports = { sanitizeChatMessages };
