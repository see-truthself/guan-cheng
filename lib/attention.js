/**
 * lib/attention.js — 持久注意力（神聚的持续版，V7.1）
 *
 * 回答三个问题：此刻在陪谁聊什么 / 正在推进什么 / 值得惦记什么。
 *
 * 设计（三 Loop 规划 + 修正评审定稿）：
 *   - 校准归 A：每轮对话用最新消息校准 topic 与置信度（同话题抬分，换话题切换）
 *   - 漂移归 B：life-loop 心跳调用 decay()，置信度半衰；衰到底自动回落 idle
 *   - 单写者：状态变更全部走本模块方法（内存单例 + 原子落盘），无锁
 *   - 落盘异步：calibrate/decay 只改内存并挂异步写（与 heart/memory/session 一致），
 *     不让同步 IO 卡在 SSE 主链上；读取一律走内存单例，语义不受写延迟影响。
 *     需要"立刻可见"的场景（测试、reset、关停）用 saveSync / flush。
 *   - 回退：attention 无有效值时，调用方退回 rhythm 的每轮现判（旧路径不删）
 *
 * 状态形如：
 *   { topic: 'V7 架构', entities: ['attention','life-loop'], goal: '',
 *     confidence: 0.72, updatedAt: 1693890000000 }
 *   idle 时 topic 为 null。
 */
const fs = require('fs');
const path = require('path');

const STATE_FILE = 'attention-state.json';
const STATE_PATH = path.join(__dirname, '..', 'data', STATE_FILE);

const CONFIDENCE_HALF_LIFE_MS = 20 * 60 * 1000; // 20 分钟半衰：不说话它自己会"走神"
const IDLE_FLOOR = 0.15;                        // 衰减到此以下 → 回落 idle
const SWITCH_THRESHOLD = 0.25;                  // 新话题校准时，旧置信低于此直接切
const CALM_TOPUP = 0.12;                        // 同话题每轮校准的抬分
const CAP = 0.95;                               // 天花板：再热的话题也不到 1（留不确定空间）

// 本轮实体抽取：技术词/项目词命中（轻规则，零 LLM）
const ENTITY_RE = /[A-Za-z][A-Za-z0-9_.-]{2,}|[\u4e00-\u9fff]{2,8}(?=架构|模块|工具|记忆|心跳|循环|语音|精灵|任务)/g;

let cached = null; // 内存单例

function load() {
  if (cached) return cached;
  try {
    cached = JSON.parse(fs.readFileSync(STATE_PATH, 'utf-8'));
  } catch {
    cached = { topic: null, entities: [], goal: '', confidence: 0, updatedAt: 0 };
  }
  return cached;
}

/**
 * 同步原子落盘（仅供测试/reset/关停使用）。
 * 热路径一律走 saveAsync——同步写在 SSE 主链上会阻塞心跳与下一轮首字。
 */
function saveSync() {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    const tmp = `${STATE_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cached, null, 2), 'utf-8');
    fs.renameSync(tmp, STATE_PATH); // 原子落盘
  } catch (e) {
    console.error('[attention] 落盘失败:', e.message);
  }
}

// 异步写串行链：多次 saveAsync 不并发 rename，避免临时文件交错
let writeChain = Promise.resolve();

/**
 * 异步落盘（热路径用）。返回 promise 供 await；主链上直接不 await 即可。
 * cached 是内存单例，读取方（promptBlock/getState）永远看到最新值，
 * 因此"写晚一点"不影响任何语义——最坏只是进程猝死丢最后一次校准。
 */
function saveAsync() {
  const snapshot = JSON.stringify(cached, null, 2);
  writeChain = writeChain
    .then(async () => {
      await fs.promises.mkdir(path.dirname(STATE_PATH), { recursive: true });
      const tmp = `${STATE_PATH}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, snapshot, 'utf-8');
      await fs.promises.rename(tmp, STATE_PATH); // 原子落盘
    })
    .catch(e => console.error('[attention] 异步落盘失败:', e.message));
  return writeChain;
}

/** 等待所有挂起的异步写完成（关停/测试收尾用） */
function flush() {
  return writeChain;
}

function extractEntities(text) {
  const hits = String(text || '').match(ENTITY_RE) || [];
  return [...new Set(hits)].slice(0, 5);
}

/**
 * 两句话是否在说同一件事。
 *
 * 实体抽取取的是"首个命中词"，同一件事换个说法会抽出不同字符串
 * （"架构的心跳" vs "心跳"）。只做相等比较会把连续同话题判成换话题，
 * 每轮 -0.08，几轮就跌破地板回落 idle——持续注意力等于没生效。
 * 这里用"子串包含 + 实体交集"判定相关性：有关联就抬分，不降温。
 */
function isRelated(newTopic, entities, s) {
  if (!newTopic || !s.topic) return false;
  if (newTopic === s.topic) return true;
  if (newTopic.includes(s.topic) || s.topic.includes(newTopic)) return true;
  const prev = new Set(s.entities || []);
  return (entities || []).some(e => prev.has(e));
}

/**
 * A 每轮校准：同话题抬分、新话题切换、顺手记实体。
 * @param {string} userText
 * @param {string} [focus] rhythm 判出的焦点（陪伴/陪练/写作/闲聊），作 topic 的粗分类
 */
function calibrate(userText, focus) {
  const s = load();
  const text = String(userText || '').trim();
  if (!text) return s;

  const entities = extractEntities(text);
  const newTopic = entities[0] || (focus ? `${focus}对话` : null);

  if (!s.topic) {
    // 从 idle 醒来
    s.topic = newTopic;
    s.entities = entities;
    s.confidence = 0.35;
  } else if (newTopic && newTopic !== s.topic && isRelated(newTopic, entities, s)) {
    // 同一件事换了种说法 → 抬分；话题取更具体的那个（更长的表述）
    s.confidence = Math.min(CAP, s.confidence + CALM_TOPUP);
    if (newTopic.length > String(s.topic).length) s.topic = newTopic;
    s.entities = [...new Set([...entities, ...s.entities])].slice(0, 8);
  } else if (newTopic && newTopic !== s.topic) {
    if (s.confidence < SWITCH_THRESHOLD) {
      // 旧焦点已经很弱 → 直接切
      s.topic = newTopic;
      s.entities = entities;
      s.confidence = 0.35;
    } else {
      // 新内容与旧焦点并存 → 旧焦点略降温，实体补充
      s.confidence = Math.max(IDLE_FLOOR, s.confidence - 0.08);
      s.entities = [...new Set([...entities, ...s.entities])].slice(0, 8);
    }
  } else {
    // 同话题 → 抬分
    s.confidence = Math.min(CAP, s.confidence + CALM_TOPUP);
    if (entities.length) {
      s.entities = [...new Set([...entities, ...s.entities])].slice(0, 8);
    }
  }
  s.updatedAt = Date.now();
  saveAsync();
  return s;
}

/**
 * B 心跳漂移：置信度半衰。衰到地板以下自动回落 idle。
 * 由 life-loop 每分钟调用（拿遥控器，不摸日记本）。
 */
function decay() {
  const s = load();
  if (!s.topic || !s.updatedAt) return s;
  const elapsed = Date.now() - s.updatedAt;
  if (elapsed <= 0) return s;
  s.confidence = s.confidence * Math.pow(0.5, elapsed / CONFIDENCE_HALF_LIFE_MS);
  if (s.confidence < IDLE_FLOOR) {
    s.topic = null;
    s.entities = [];
    s.confidence = 0;
    console.log('[attention] 焦点已淡，回落 idle');
  }
  s.updatedAt = Date.now();
  saveAsync();
  return s;
}

/**
 * A 注入 prompt 的【此刻重心】块。无有效焦点返回空串（调用方回退 rhythm）。
 */
function promptBlock() {
  const s = load();
  if (!s.topic || s.confidence < IDLE_FLOOR) return '';
  const ents = s.entities.length ? `（相关：${s.entities.slice(0, 4).join('、')}）` : '';
  return `【持续注意】你正惦记着「${s.topic}」${ents}，专注度 ${Math.round(s.confidence * 100)}%。若与此相关，自然承接；若明显岔开，跟随新的。`;
}

function getState() { return { ...load() }; }

/** 测试钩子：清内存缓存从盘重读（生产勿用——单例语义靠内存维持） */
function _reload() { cached = null; return load(); }

function reset() {
  cached = { topic: null, entities: [], goal: '', confidence: 0, updatedAt: Date.now() };
  saveSync(); // reset 是测试/管理钩子，必须同步可见
  return cached;
}

module.exports = {
  calibrate, decay, promptBlock, getState, reset, extractEntities, _reload,
  flush,      // 等挂起的异步写落地（关停/测试收尾）
  saveSync,   // 同步强制落盘（reset 用；热路径勿用）
  saveAsync,
};
